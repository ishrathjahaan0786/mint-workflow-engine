import { GoogleGenAI } from "@google/genai";
import { HttpError, validateWorkflowGraph } from "./graphValidator.js";
import { isUuid } from "./middleware.js";
import {
  replaceVersionGraph,
  tasks,
  users,
  workflowNodes,
  workflowVersions,
  workflows,
} from "./store.js";
import type { EdgeInput, GraphData, NodeInput, Workflow } from "./types.js";

const DEFAULT_MODEL = "gemini-helium";

const SYSTEM_INSTRUCTIONS = `
You are an expert workflow automation architect.

Your task is to convert a user's natural-language description
into a structured workflow graph.

SUPPORTED NODE TYPES:
1. trigger
2. condition
3. webhook
4. task

GRAPH RULES:
- Every graph must contain exactly one trigger node.
- Every node must have a unique node_key.
- All nodes must be reachable from the trigger.
- Cycles are forbidden.
- Every edge must reference existing node keys.

TRIGGER CONFIGURATION:
{ "event": "api" }

CONDITION CONFIGURATION:
{
  "conditions": [{ "field": "amount", "operator": ">", "value": 1000 }],
  "logic": "AND"
}
Supported operators: ==, !=, >, >=, <, <=, contains, starts_with, is_empty
Supported logical operators: AND, OR
A condition must have true and false outgoing branches.

WEBHOOK CONFIGURATION:
{
  "method": "POST",
  "url": "https://example.com/webhook",
  "headers": {},
  "body": {},
  "timeout": 15,
  "retries": 2
}
Use only HTTPS webhook URLs.

TASK CONFIGURATION:
{
  "task_type": "approval",
  "title": "Review request",
  "description": "Review and approve the request",
  "assigned_to": "USER_UUID",
  "form_data": {}
}
Task types must come exclusively from the supplied tenant task types.
Task assignments must use only supplied active tenant user IDs.
Do not invent user IDs or task types.

EDGE BRANCHES:
- trigger: default
- condition: true, false
- webhook: success, failure
- task: completed, rejected

Return JSON only with shape:
{
  "clarification_needed": false,
  "clarification_question": null,
  "nodes": [{ "node_key": "trigger_1", "node_type": "trigger", "name": "API Trigger", "config": { "event": "api" }, "position_x": 0, "position_y": 0 }],
  "edges": [{ "source_node_key": "trigger_1", "target_node_key": "next_node", "branch_key": "default" }]
}
`;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new HttpError(
      503,
      "AI workflow generation is not configured. GEMINI_API_KEY is missing."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

function parseAiResponse(responseText: string | undefined): Record<string, unknown> {
  if (!responseText || !responseText.trim()) {
    throw new HttpError(502, "AI returned an empty response");
  }
  let cleaned = responseText.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.split("\n").slice(1).join("\n");
    if (cleaned.endsWith("```")) {
      cleaned = cleaned.slice(0, -3);
    }
    cleaned = cleaned.trim();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new HttpError(502, "AI returned invalid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new HttpError(502, "AI response must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

function validateTenantTaskReferences(
  nodes: NodeInput[],
  activeUserIds: Set<string>,
  allowedTaskTypes: Set<string>
): void {
  for (const node of nodes) {
    if (node.node_type !== "task") continue;
    const config = node.config ?? {};
    const taskType = config.task_type;
    if (typeof taskType !== "string" || !taskType) {
      throw new HttpError(400, `Task node '${node.node_key}' must specify a task_type`);
    }
    if (!allowedTaskTypes.has(taskType)) {
      throw new HttpError(400, `Task type '${taskType}' is not available for this tenant`);
    }
    const assignedTo = config.assigned_to;
    if (assignedTo !== undefined && assignedTo !== null) {
      if (typeof assignedTo !== "string" || !isUuid(assignedTo)) {
        throw new HttpError(400, "Invalid task assignee UUID");
      }
      if (!activeUserIds.has(assignedTo)) {
        throw new HttpError(
          400,
          "AI generated a task assignment outside the active tenant users"
        );
      }
    }
  }
}

export async function generateWorkflowGraph(
  workflow: Workflow,
  description: string
): Promise<Record<string, unknown>> {
  const tenantUsers = Array.from(users.values()).filter(
    (u) => u.tenant_id === workflow.tenant_id && u.is_active
  );
  const taskTypeSet = new Set<string>();
  for (const t of tasks.values()) {
    if (t.tenant_id === workflow.tenant_id && t.task_type.trim()) {
      taskTypeSet.add(t.task_type.trim());
    }
  }
  const tenantWorkflowIds = new Set(
    Array.from(workflows.values())
      .filter((w) => w.tenant_id === workflow.tenant_id)
      .map((w) => w.id)
  );
  const tenantVersionIds = new Set(
    Array.from(workflowVersions.values())
      .filter((v) => tenantWorkflowIds.has(v.workflow_id))
      .map((v) => v.id)
  );
  for (const node of workflowNodes.values()) {
    if (
      tenantVersionIds.has(node.workflow_version_id) &&
      node.node_type === "task" &&
      typeof node.config?.task_type === "string" &&
      node.config.task_type.trim()
    ) {
      taskTypeSet.add(node.config.task_type.trim());
    }
  }
  const taskTypes = Array.from(taskTypeSet).sort();

  const userContext = tenantUsers.map((u) => ({
    id: u.id,
    name: u.name,
    role: u.role,
  }));

  const prompt = `AVAILABLE ACTIVE TENANT USERS:\n${JSON.stringify(
    userContext,
    null,
    2
  )}\n\nAVAILABLE TENANT TASK TYPES:\n${JSON.stringify(
    taskTypes,
    null,
    2
  )}\n\nUSER WORKFLOW DESCRIPTION:\n${description}`;

  const ai = getGeminiClient();
  const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;

  let outputText: string | undefined;
  try {
    const interaction = await ai.interactions.create({
      model,
      input: prompt,
      system_instruction: SYSTEM_INSTRUCTIONS,
      response_format: { type: "text", mime_type: "application/json" },
      store: false,
    });
    outputText = interaction.output_text;
  } catch (err) {
    console.error("[MINT] Gemini interaction failed:", err);
    throw new HttpError(502, "AI workflow generation failed");
  }

  const result = parseAiResponse(outputText);
  const clarificationNeeded = result.clarification_needed ?? false;
  if (typeof clarificationNeeded !== "boolean") {
    throw new HttpError(502, "Invalid clarification_needed value from AI");
  }

  if (clarificationNeeded) {
    const question = result.clarification_question;
    if (typeof question !== "string" || !question.trim()) {
      throw new HttpError(502, "AI did not provide a clarification question");
    }
    return {
      success: false,
      clarification_needed: true,
      clarification_question: question,
      message: "More information is required before generating the workflow.",
      version_id: null,
      version_number: null,
      graph: null,
    };
  }

  const rawNodes = result.nodes;
  const rawEdges = result.edges;
  if (!Array.isArray(rawNodes) || !Array.isArray(rawEdges)) {
    throw new HttpError(502, "AI generated an invalid graph structure");
  }
  if (rawNodes.length === 0) {
    throw new HttpError(400, "AI generated an empty workflow");
  }

  const nodes: NodeInput[] = rawNodes.map((n) => {
    const obj = n as Record<string, unknown>;
    return {
      node_key: String(obj.node_key ?? ""),
      node_type: String(obj.node_type ?? ""),
      name: String(obj.name ?? ""),
      config:
        obj.config && typeof obj.config === "object" && !Array.isArray(obj.config)
          ? (obj.config as Record<string, unknown>)
          : {},
      position_x: Number(obj.position_x ?? 0),
      position_y: Number(obj.position_y ?? 0),
    };
  });

  const edges: EdgeInput[] = rawEdges.map((e) => {
    const obj = e as Record<string, unknown>;
    return {
      source_node_key: String(obj.source_node_key ?? ""),
      target_node_key: String(obj.target_node_key ?? ""),
      branch_key: String(obj.branch_key ?? "default"),
    };
  });

  validateTenantTaskReferences(
    nodes,
    new Set(tenantUsers.map((u) => u.id)),
    new Set(taskTypes)
  );
  validateWorkflowGraph(nodes, edges);

  const draftVersion = Array.from(workflowVersions.values())
    .filter((v) => v.workflow_id === workflow.id && v.status === "draft")
    .sort((a, b) => b.version_number - a.version_number)[0];

  if (!draftVersion) {
    throw new HttpError(404, "No editable draft version found");
  }

  const graph: GraphData = {
    nodes: nodes.map((n) => ({
      node_key: n.node_key,
      node_type: n.node_type,
      name: n.name,
      config: n.config ?? {},
      position_x: n.position_x ?? 0,
      position_y: n.position_y ?? 0,
    })),
    edges: edges.map((e) => ({
      source_node_key: e.source_node_key,
      target_node_key: e.target_node_key,
      branch_key: e.branch_key ?? "default",
    })),
  };

  replaceVersionGraph(draftVersion, graph);

  return {
    success: true,
    clarification_needed: false,
    clarification_question: null,
    message: "AI-generated workflow saved as a draft. Review it before publishing.",
    version_id: draftVersion.id,
    version_number: draftVersion.version_number,
    graph: draftVersion.graph,
  };
}
