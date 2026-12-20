import crypto from "node:crypto";
import { HttpError } from "./graphValidator.js";
import {
  nodeExecutions,
  nowIso,
  tasks,
  users,
  workflowEdges,
  workflowExecutions,
  workflowNodes,
  workflowVersions,
} from "./store.js";
import type {
  NodeExecution,
  Task,
  Workflow,
  WorkflowEdge,
  WorkflowExecution,
  WorkflowNode,
  WorkflowVersion,
} from "./types.js";
import { executeWebhook } from "./webhookService.js";

export function getPublishedVersion(workflowId: string): WorkflowVersion | null {
  const candidates = Array.from(workflowVersions.values())
    .filter((v) => v.workflow_id === workflowId && v.status === "published")
    .sort((a, b) => b.version_number - a.version_number);
  return candidates[0] ?? null;
}

export function findExistingExecution(
  tenantId: string,
  workflowId: string,
  idempotencyKey: string
): WorkflowExecution | null {
  for (const exec of workflowExecutions.values()) {
    if (
      exec.tenant_id === tenantId &&
      exec.workflow_id === workflowId &&
      exec.idempotency_key === idempotencyKey
    ) {
      return exec;
    }
  }
  return null;
}

function getContextValue(context: Record<string, unknown>, field: string): unknown {
  let value: unknown = context;
  for (const part of field.split(".")) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return undefined;
    }
    if (!Object.prototype.hasOwnProperty.call(value, part)) {
      return undefined;
    }
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}

function evaluateSingleCondition(
  condition: Record<string, unknown>,
  context: Record<string, unknown>
): boolean {
  const field = condition.field;
  const operator = condition.operator;
  const expected = condition.value;

  if (typeof field !== "string" || !field) {
    throw new Error("Condition field is required");
  }

  const actual = getContextValue(context, field);

  switch (operator) {
    case "==":
      return actual === expected;
    case "!=":
      return actual !== expected;
    case ">":
      return (
        actual !== undefined &&
        actual !== null &&
        expected !== undefined &&
        expected !== null &&
        (actual as number | string) > (expected as number | string)
      );
    case ">=":
      return (
        actual !== undefined &&
        actual !== null &&
        expected !== undefined &&
        expected !== null &&
        (actual as number | string) >= (expected as number | string)
      );
    case "<":
      return (
        actual !== undefined &&
        actual !== null &&
        expected !== undefined &&
        expected !== null &&
        (actual as number | string) < (expected as number | string)
      );
    case "<=":
      return (
        actual !== undefined &&
        actual !== null &&
        expected !== undefined &&
        expected !== null &&
        (actual as number | string) <= (expected as number | string)
      );
    case "contains":
      if (typeof actual === "string") {
        return actual.includes(String(expected));
      }
      if (Array.isArray(actual)) {
        return actual.includes(expected);
      }
      if (actual !== null && typeof actual === "object") {
        return Object.prototype.hasOwnProperty.call(actual, String(expected));
      }
      return false;
    case "starts_with":
      return typeof actual === "string" && typeof expected === "string" && actual.startsWith(expected);
    case "is_empty":
      if (actual === undefined || actual === null || actual === "") return true;
      if (Array.isArray(actual)) return actual.length === 0;
      if (typeof actual === "object") return Object.keys(actual).length === 0;
      return false;
    default:
      throw new Error(`Unsupported condition operator: ${String(operator)}`);
  }
}

export function evaluateCondition(
  config: Record<string, unknown>,
  context: Record<string, unknown>
): boolean {
  const rawConditions = config.conditions !== undefined ? config.conditions : [config];
  if (!Array.isArray(rawConditions) || rawConditions.length === 0) {
    throw new Error("Condition must contain at least one condition");
  }

  const logic = String(config.logic ?? config.logical_operator ?? "AND").toUpperCase();
  if (logic !== "AND" && logic !== "OR") {
    throw new Error("Condition logic must be AND or OR");
  }

  const results = rawConditions.map((c) => {
    if (typeof c !== "object" || c === null || Array.isArray(c)) {
      throw new Error("Each condition must be an object");
    }
    return evaluateSingleCondition(c as Record<string, unknown>, context);
  });

  return logic === "AND" ? results.every(Boolean) : results.some(Boolean);
}

function validateTaskAssignee(tenantId: string, assignedTo: unknown): string | null {
  if (!assignedTo) return null;
  const userId = String(assignedTo);
  const user = users.get(userId);
  if (!user || user.tenant_id !== tenantId || !user.is_active) {
    throw new Error("Task assignee must be an active user belonging to the same tenant");
  }
  return user.id;
}

function selectNextEdge(
  nodeType: string,
  output: Record<string, unknown>,
  candidates: WorkflowEdge[]
): WorkflowEdge | null {
  if (candidates.length === 0) return null;

  let branch: string;
  if (nodeType === "condition") {
    branch = output.result ? "true" : "false";
  } else if (nodeType === "webhook") {
    branch = output.success ? "success" : "failure";
  } else if (nodeType === "task") {
    branch = String(output.decision ?? "");
  } else {
    branch = "default";
  }

  let selected = candidates.filter((e) => e.branch_key === branch);
  if (selected.length > 1) {
    throw new Error(`Multiple outgoing edges selected for branch ${branch}`);
  }

  if (selected.length === 0 && nodeType === "task" && branch === "completed") {
    selected = candidates.filter((e) => e.branch_key === "default");
  }

  if (selected.length > 1) {
    throw new Error("Multiple default edges found");
  }

  return selected[0] ?? null;
}

export async function runWorkflow(
  execution: WorkflowExecution,
  version: WorkflowVersion,
  startNodeId?: string
): Promise<void> {
  let currentNodeExecution: NodeExecution | null = null;

  try {
    const nodes = Array.from(workflowNodes.values()).filter(
      (n) => n.workflow_version_id === version.id
    );
    const edges = Array.from(workflowEdges.values()).filter(
      (e) => e.workflow_version_id === version.id
    );

    const nodeMap = new Map<string, WorkflowNode>();
    for (const n of nodes) nodeMap.set(n.id, n);

    const outgoing = new Map<string, WorkflowEdge[]>();
    for (const e of edges) {
      const list = outgoing.get(e.source_node_id) ?? [];
      list.push(e);
      outgoing.set(e.source_node_id, list);
    }

    let currentNode: WorkflowNode | undefined;
    if (!startNodeId) {
      const triggers = nodes.filter((n) => n.node_type === "trigger");
      if (triggers.length !== 1) {
        throw new Error("Workflow must have exactly one trigger");
      }
      currentNode = triggers[0];
    } else {
      currentNode = nodeMap.get(startNodeId);
      if (!currentNode) {
        throw new Error("Resume node not found");
      }
    }

    const visited = new Set<string>();

    while (currentNode) {
      if (visited.has(currentNode.id)) {
        throw new Error("Workflow contains a cycle");
      }
      visited.add(currentNode.id);

      const nodeExecId = crypto.randomUUID();
      const ts = nowIso();
      currentNodeExecution = {
        id: nodeExecId,
        execution_id: execution.id,
        node_id: currentNode.id,
        status: "running",
        input_data: structuredClone(execution.execution_context),
        output_data: {},
        error_message: null,
        attempt_number: 1,
        started_at: ts,
        completed_at: null,
        created_at: ts,
      };
      nodeExecutions.set(nodeExecId, currentNodeExecution);

      const config = currentNode.config ?? {};
      let output: Record<string, unknown>;

      if (currentNode.node_type === "trigger") {
        output = structuredClone(execution.trigger_payload);
      } else if (currentNode.node_type === "condition") {
        const result = evaluateCondition(config, execution.execution_context);
        output = { result };
      } else if (currentNode.node_type === "task") {
        const assignedTo = validateTaskAssignee(execution.tenant_id, config.assigned_to);
        const taskId = crypto.randomUUID();
        const task: Task = {
          id: taskId,
          tenant_id: execution.tenant_id,
          execution_id: execution.id,
          node_execution_id: currentNodeExecution.id,
          assigned_to: assignedTo,
          title: String(config.title ?? currentNode.name),
          description: config.description !== undefined ? String(config.description) : null,
          task_type: String(config.task_type ?? "approval"),
          form_data:
            config.form_data && typeof config.form_data === "object" && !Array.isArray(config.form_data)
              ? structuredClone(config.form_data as Record<string, unknown>)
              : {},
          status: "pending",
          response_data: {},
          created_at: nowIso(),
          completed_at: null,
        };
        tasks.set(taskId, task);

        currentNodeExecution.status = "waiting";
        currentNodeExecution.output_data = {
          task_required: true,
          task_id: taskId,
        };
        execution.status = "paused";
        return;
      } else if (currentNode.node_type === "webhook") {
        output = await executeWebhook(config, execution.execution_context);
      } else {
        throw new Error(`Unsupported node type: ${currentNode.node_type}`);
      }

      currentNodeExecution.output_data = output;
      currentNodeExecution.status = "completed";
      currentNodeExecution.completed_at = nowIso();

      execution.execution_context = {
        ...execution.execution_context,
        [currentNode.name]: output,
        last_node: {
          node_id: currentNode.id,
          node_key: currentNode.node_key,
          node_type: currentNode.node_type,
          output,
        },
      };

      const candidates = outgoing.get(currentNode.id) ?? [];
      const selected = selectNextEdge(currentNode.node_type, output, candidates);
      if (!selected) {
        currentNode = undefined;
        continue;
      }
      currentNode = nodeMap.get(selected.target_node_id);
      if (!currentNode) {
        throw new Error("Target workflow node not found");
      }
    }

    execution.status = "completed";
    execution.completed_at = nowIso();
    execution.error_message = null;
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 2000);
    if (currentNodeExecution) {
      currentNodeExecution.status = "failed";
      currentNodeExecution.error_message = message;
      currentNodeExecution.completed_at = nowIso();
    }
    execution.status = "failed";
    execution.error_message = message;
    execution.completed_at = nowIso();
  }
}

export async function startExecution(
  workflow: Workflow,
  payload: Record<string, unknown>,
  idempotencyKey: string | null = null
): Promise<WorkflowExecution> {
  if (idempotencyKey) {
    const existing = findExistingExecution(workflow.tenant_id, workflow.id, idempotencyKey);
    if (existing) return existing;
  }

  const version = getPublishedVersion(workflow.id);
  if (!version) {
    throw new HttpError(400, "Workflow has no published version");
  }

  const ts = nowIso();
  const execution: WorkflowExecution = {
    id: crypto.randomUUID(),
    tenant_id: workflow.tenant_id,
    workflow_id: workflow.id,
    workflow_version_id: version.id,
    status: "running",
    trigger_payload: structuredClone(payload),
    execution_context: structuredClone(payload),
    idempotency_key: idempotencyKey,
    error_message: null,
    started_at: ts,
    completed_at: null,
    created_at: ts,
  };
  workflowExecutions.set(execution.id, execution);

  await runWorkflow(execution, version);
  return execution;
}

export async function resumeAfterTask(
  task: Task,
  decision: "completed" | "rejected"
): Promise<WorkflowExecution> {
  const nodeExec = nodeExecutions.get(task.node_execution_id);
  if (!nodeExec) {
    throw new Error("Task node execution not found");
  }
  const execution = workflowExecutions.get(task.execution_id);
  if (!execution) {
    throw new Error("Workflow execution not found");
  }
  if (execution.status !== "paused") {
    throw new Error("Workflow execution is not paused");
  }
  const version = workflowVersions.get(execution.workflow_version_id);
  if (!version) {
    throw new Error("Workflow version not found");
  }

  const edges = Array.from(workflowEdges.values()).filter(
    (e) => e.workflow_version_id === version.id && e.source_node_id === nodeExec.node_id
  );

  let selected = edges.filter((e) => e.branch_key === decision);
  if (selected.length === 0 && decision === "completed") {
    selected = edges.filter((e) => e.branch_key === "default");
  }
  if (selected.length > 1) {
    throw new Error("Multiple task continuation branches found");
  }

  nodeExec.status = "completed";
  nodeExec.completed_at = nowIso();
  nodeExec.output_data = {
    task_id: task.id,
    decision,
    response_data: task.response_data,
  };

  execution.execution_context = {
    ...execution.execution_context,
    task: {
      task_id: task.id,
      decision,
      response_data: task.response_data,
    },
  };

  if (selected.length === 0) {
    if (decision === "rejected") {
      execution.status = "failed";
      execution.error_message = "Human task was rejected";
    } else {
      execution.status = "completed";
      execution.error_message = null;
    }
    execution.completed_at = nowIso();
    return execution;
  }

  execution.status = "running";
  await runWorkflow(execution, version, selected[0].target_node_id);
  return execution;
}
