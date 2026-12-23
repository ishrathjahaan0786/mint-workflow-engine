import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import { generateWorkflowGraph } from "./src/aiWorkflowService.js";
import {
  findExistingExecution,
  getPublishedVersion,
  resumeAfterTask,
  startExecution,
} from "./src/executionService.js";
import { HttpError, validateWorkflowGraph } from "./src/graphValidator.js";
import {
  type AuthenticatedRequest,
  errorHandler,
  isUuid,
  requireAuth,
} from "./src/middleware.js";
import { checkRateLimit } from "./src/rateLimit.js";
import {
  createAccessToken,
  generateSecret,
  verifyPassword,
  verifyWebhookSignature,
} from "./src/security.js";
import {
  SEEDED_TENANT_IDS,
  auditLogs,
  copyVersionGraph,
  createAuditLog,
  getOrCreateTenantSettings,
  loadRelationalGraph,
  nodeExecutions,
  nowIso,
  outboxEvents,
  replaceVersionGraph,
  seedStore,
  tasks,
  tenants,
  users,
  workflowExecutions,
  workflowNodes,
  workflowVersions,
  workflows,
} from "./src/store.js";
import type {
  EdgeInput,
  GraphData,
  NodeInput,
  OutboxEvent,
  Task,
  Workflow,
  WorkflowExecution,
  WorkflowVersion,
} from "./src/types.js";

const MAX_BODY_SIZE = 1_048_576; // 1 MB
const MAX_IDEMPOTENCY_KEY_LENGTH = 255;

seedStore();

const app = express();

// Capture raw body for webhook HMAC-SHA256 verification before JSON parsing.
app.use(
  express.json({
    limit: "1mb",
    verify: (req: Request, _res: Response, buf: Buffer) => {
      (req as AuthenticatedRequest).rawBody = buf;
    },
  })
);

function getWorkflowForTenant(tenantId: string, workflowId: string): Workflow {
  if (!isUuid(workflowId)) {
    throw new HttpError(400, "Invalid workflow ID");
  }
  const workflow = workflows.get(workflowId);
  if (!workflow || workflow.tenant_id !== tenantId) {
    throw new HttpError(404, "Workflow not found");
  }
  return workflow;
}

function getLatestVersion(workflowId: string): WorkflowVersion | undefined {
  return Array.from(workflowVersions.values())
    .filter((v) => v.workflow_id === workflowId)
    .sort((a, b) => b.version_number - a.version_number)[0];
}

function getNextVersionNumber(workflowId: string): number {
  const latest = getLatestVersion(workflowId);
  return (latest?.version_number ?? 0) + 1;
}

function formatExecutionResponse(execution: WorkflowExecution) {
  return {
    id: execution.id,
    workflow_id: execution.workflow_id,
    status: execution.status,
    error_message: execution.error_message,
    started_at: execution.started_at,
    completed_at: execution.completed_at,
  };
}

function formatTaskResponse(task: Task) {
  return {
    id: task.id,
    execution_id: task.execution_id,
    assigned_to: task.assigned_to,
    title: task.title,
    description: task.description,
    task_type: task.task_type,
    form_data: task.form_data,
    status: task.status,
    response_data: task.response_data,
    created_at: task.created_at,
    completed_at: task.completed_at,
  };
}

function validateTaskResponse(task: Task, responseData: unknown): Record<string, unknown> {
  if (typeof responseData !== "object" || responseData === null || Array.isArray(responseData)) {
    throw new HttpError(400, "Task response must be an object");
  }
  const data = responseData as Record<string, unknown>;
  const schema = task.form_data ?? {};
  const fields = Array.isArray(schema.fields) ? schema.fields : [];

  const allowedFields = new Set(
    fields
      .filter((f): f is Record<string, unknown> => typeof f === "object" && f !== null)
      .map((f) => String(f.name ?? ""))
      .filter(Boolean)
  );

  if (allowedFields.size > 0) {
    const unknown = Object.keys(data).filter((k) => !allowedFields.has(k)).sort();
    if (unknown.length > 0) {
      throw new HttpError(400, `Unknown response fields: ${unknown.join(", ")}`);
    }
  }

  for (const field of fields) {
    if (typeof field !== "object" || field === null) continue;
    const f = field as Record<string, unknown>;
    const name = typeof f.name === "string" ? f.name : "";
    if (!name) continue;
    const value = data[name];

    if (f.required && (value === undefined || value === null || value === "")) {
      throw new HttpError(400, `Field '${name}' is required`);
    }
    if (value === undefined || value === null) continue;

    const fieldType = f.type;
    let valid = true;
    if (fieldType === "string") valid = typeof value === "string";
    else if (fieldType === "number") valid = typeof value === "number" && Number.isFinite(value);
    else if (fieldType === "boolean") valid = typeof value === "boolean";
    else if (fieldType === "array") valid = Array.isArray(value);
    else if (fieldType === "object")
      valid = typeof value === "object" && !Array.isArray(value);

    if (!valid) {
      throw new HttpError(400, `Invalid value type for field '${name}'`);
    }

    if (Array.isArray(f.options) && !f.options.includes(value)) {
      throw new HttpError(400, `Invalid option for field '${name}'`);
    }
  }

  return data;
}

// ---------------------------------------------------------------------------
// Root & Health
// ---------------------------------------------------------------------------

app.get("/api/v1", (_req: Request, res: Response) => {
  res.json({
    title: "MINT Workflow Engine API",
    description: "Multi-tenant AI-assisted workflow automation platform",
    version: "1.0.0",
    storage: "in-memory-preview-only",
    seeded_tenants: SEEDED_TENANT_IDS,
    endpoints: [
      "GET /health",
      "POST /api/v1/auth/login",
      "GET /api/v1/auth/me",
      "GET /api/v1/users",
      "GET /api/v1/workflows",
      "POST /api/v1/workflows",
      "GET /api/v1/workflows/:workflowId",
      "PATCH /api/v1/workflows/:workflowId",
      "PATCH /api/v1/workflows/:workflowId/archive",
      "DELETE /api/v1/workflows/:workflowId",
      "POST /api/v1/workflows/:workflowId/duplicate",
      "PUT /api/v1/workflows/:workflowId/graph",
      "POST /api/v1/workflows/:workflowId/versions/draft",
      "GET /api/v1/workflows/:workflowId/versions",
      "GET /api/v1/workflows/:workflowId/versions/:versionId/graph",
      "POST /api/v1/workflows/:workflowId/versions/:versionId/publish",
      "POST /api/v1/workflows/:workflowId/versions/:versionId/rollback",
      "POST /api/v1/workflows/:workflowId/execute",
      "GET /api/v1/executions",
      "GET /api/v1/workflows/:workflowId/executions",
      "GET /api/v1/workflows/:workflowId/executions/:executionId",
      "GET /api/v1/workflows/:workflowId/executions/:executionId/nodes",
      "POST /api/v1/workflows/:workflowId/ai-generate",
      "GET /api/v1/tasks/my",
      "GET /api/v1/tasks/:taskId",
      "POST /api/v1/tasks/:taskId/complete",
      "POST /api/v1/tasks/:taskId/reject",
      "POST /api/v1/tasks/:taskId/reassign",
      "GET /api/v1/tenant",
      "GET /api/v1/tenant/settings",
      "PATCH /api/v1/tenant/settings",
      "POST /api/v1/tenant/settings/rotate-webhook-secret",
      "GET /api/v1/audit-logs",
      "POST /api/v1/webhooks/:tenantId/:workflowId",
    ],
  });
});

app.get("/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    service: "workflow-engine-api",
  });
});

// ---------------------------------------------------------------------------
// Authentication
// ---------------------------------------------------------------------------

app.post("/api/v1/auth/login", (req: Request, res: Response, next: NextFunction) => {
  try {
    const body =
      typeof req.body === "object" && req.body !== null && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const tenantId = typeof body.tenant_id === "string" ? body.tenant_id.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";

    if (!isUuid(tenantId) || !email || !password) {
      throw new HttpError(400, "Valid tenant_id, email, and password are required");
    }

    const tenant = tenants.get(tenantId);
    if (!tenant || !tenant.is_active) {
      throw new HttpError(401, "Invalid credentials");
    }

    const user = Array.from(users.values()).find(
      (u) => u.tenant_id === tenantId && u.email === email && u.is_active
    );
    if (!user || !verifyPassword(password, user.password_hash)) {
      throw new HttpError(401, "Invalid credentials");
    }

    const accessToken = createAccessToken(user.id, user.tenant_id);
    res.json({
      access_token: accessToken,
      token_type: "bearer",
    });
  } catch (err) {
    next(err);
  }
});

app.get("/api/v1/auth/me", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.currentUser!;
  res.json({
    id: user.id,
    tenant_id: user.tenant_id,
    name: user.name,
    email: user.email,
    role: user.role,
  });
});

// ---------------------------------------------------------------------------
// Workflows
// ---------------------------------------------------------------------------

app.post(
  "/api/v1/workflows",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.currentUser!;
      const body = req.body ?? {};
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 150) {
        throw new HttpError(400, "Workflow name must be between 1 and 150 characters");
      }
      const description =
        typeof body.description === "string" ? body.description : null;
      const triggerType =
        typeof body.trigger_type === "string" && body.trigger_type.trim()
          ? body.trigger_type.trim()
          : "api";

      const ts = nowIso();
      const workflow: Workflow = {
        id: crypto.randomUUID(),
        tenant_id: user.tenant_id,
        name,
        description,
        status: "draft",
        trigger_type: triggerType,
        webhook_slug: null,
        created_by: user.id,
        created_at: ts,
        updated_at: ts,
      };
      workflows.set(workflow.id, workflow);

      const initialVersion: WorkflowVersion = {
        id: crypto.randomUUID(),
        workflow_id: workflow.id,
        version_number: 1,
        graph: { nodes: [], edges: [] },
        status: "draft",
        created_at: ts,
      };
      workflowVersions.set(initialVersion.id, initialVersion);

      res.status(201).json(workflow);
    } catch (err) {
      next(err);
    }
  }
);

app.get("/api/v1/workflows", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.currentUser!;
  const list = Array.from(workflows.values())
    .filter((w) => w.tenant_id === user.tenant_id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  res.json(list);
});

app.get(
  "/api/v1/workflows/:workflowId",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const workflow = getWorkflowForTenant(
        req.currentUser!.tenant_id,
        String(req.params.workflowId)
      );
      res.json(workflow);
    } catch (err) {
      next(err);
    }
  }
);

app.patch(
  "/api/v1/workflows/:workflowId",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const workflow = getWorkflowForTenant(
        req.currentUser!.tenant_id,
        String(req.params.workflowId)
      );
      if (workflow.status === "archived") {
        throw new HttpError(409, "Archived workflows cannot be updated");
      }
      const body = req.body ?? {};
      if (body.name !== undefined) {
        if (typeof body.name !== "string" || !body.name.trim() || body.name.length > 150) {
          throw new HttpError(400, "Workflow name must be between 1 and 150 characters");
        }
        workflow.name = body.name.trim();
      }
      if (body.description !== undefined) {
        workflow.description =
          typeof body.description === "string" ? body.description : null;
      }
      workflow.updated_at = nowIso();
      res.json(workflow);
    } catch (err) {
      next(err);
    }
  }
);

app.patch(
  "/api/v1/workflows/:workflowId/archive",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const workflow = getWorkflowForTenant(
        req.currentUser!.tenant_id,
        String(req.params.workflowId)
      );
      if (workflow.status !== "archived") {
        workflow.status = "archived";
        workflow.updated_at = nowIso();
      }
      res.json(workflow);
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  "/api/v1/workflows/:workflowId/duplicate",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const original = getWorkflowForTenant(
        req.currentUser!.tenant_id,
        String(req.params.workflowId)
      );
      const latestVersion = getLatestVersion(original.id);
      const ts = nowIso();

      const duplicate: Workflow = {
        id: crypto.randomUUID(),
        tenant_id: original.tenant_id,
        name: `${original.name} (Copy)`,
        description: original.description,
        trigger_type: original.trigger_type,
        status: "draft",
        webhook_slug: null,
        created_by: original.created_by,
        created_at: ts,
        updated_at: ts,
      };
      workflows.set(duplicate.id, duplicate);

      const copiedVersion: WorkflowVersion = {
        id: crypto.randomUUID(),
        workflow_id: duplicate.id,
        version_number: 1,
        graph: latestVersion
          ? structuredClone(latestVersion.graph)
          : { nodes: [], edges: [] },
        status: "draft",
        created_at: ts,
      };
      workflowVersions.set(copiedVersion.id, copiedVersion);

      if (latestVersion) {
        copyVersionGraph(latestVersion, copiedVersion);
      }

      res.status(201).json(duplicate);
    } catch (err) {
      next(err);
    }
  }
);

app.delete(
  "/api/v1/workflows/:workflowId",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const workflow = getWorkflowForTenant(
        req.currentUser!.tenant_id,
        String(req.params.workflowId)
      );
      if (workflow.status !== "archived") {
        workflow.status = "archived";
        workflow.updated_at = nowIso();
      }
      res.json(workflow);
    } catch (err) {
      next(err);
    }
  }
);

app.get("/api/v1/users", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.currentUser!;
  const activeOnly = String(req.query.active_only ?? "true").toLowerCase() !== "false";
  const skip = Math.max(Number(req.query.skip ?? 0) || 0, 0);
  const limit = Math.min(Math.max(Number(req.query.limit ?? 50) || 50, 1), 100);

  const list = Array.from(users.values())
    .filter((u) => u.tenant_id === user.tenant_id && (!activeOnly || u.is_active))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(skip, skip + limit)
    .map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      is_active: u.is_active,
    }));
  res.json(list);
});

// ---------------------------------------------------------------------------
// Workflow Graph
// ---------------------------------------------------------------------------

app.put(
  "/api/v1/workflows/:workflowId/graph",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const workflow = getWorkflowForTenant(
        req.currentUser!.tenant_id,
        String(req.params.workflowId)
      );
      const body = req.body ?? {};
      const nodes: NodeInput[] = Array.isArray(body.nodes) ? body.nodes : [];
      const edges: EdgeInput[] = Array.isArray(body.edges) ? body.edges : [];

      validateWorkflowGraph(nodes, edges);

      const version = Array.from(workflowVersions.values())
        .filter((v) => v.workflow_id === workflow.id && v.status === "draft")
        .sort((a, b) => b.version_number - a.version_number)[0];

      if (!version) {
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

      replaceVersionGraph(version, graph);
      workflow.updated_at = nowIso();

      res.json({
        version_id: version.id,
        version_number: version.version_number,
        status: version.status,
        graph: version.graph,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// Workflow Versions
// ---------------------------------------------------------------------------

app.post(
  "/api/v1/workflows/:workflowId/versions/draft",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const workflow = getWorkflowForTenant(
        req.currentUser!.tenant_id,
        String(req.params.workflowId)
      );
      if (workflow.status === "archived") {
        throw new HttpError(409, "Cannot create a draft for an archived workflow");
      }
      const latest = getLatestVersion(workflow.id);
      if (!latest) {
        throw new HttpError(404, "No existing workflow version found");
      }
      if (latest.status === "draft") {
        throw new HttpError(409, "A draft version already exists");
      }

      const version: WorkflowVersion = {
        id: crypto.randomUUID(),
        workflow_id: workflow.id,
        version_number: getNextVersionNumber(workflow.id),
        graph: structuredClone(latest.graph),
        status: "draft",
        created_at: nowIso(),
      };
      workflowVersions.set(version.id, version);
      copyVersionGraph(latest, version);

      res.json({
        version_id: version.id,
        version_number: version.version_number,
        status: version.status,
      });
    } catch (err) {
      next(err);
    }
  }
);

app.get(
  "/api/v1/workflows/:workflowId/versions",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const workflow = getWorkflowForTenant(
        req.currentUser!.tenant_id,
        String(req.params.workflowId)
      );
      const versions = Array.from(workflowVersions.values())
        .filter((v) => v.workflow_id === workflow.id)
        .sort((a, b) => b.version_number - a.version_number)
        .map((v) => ({
          id: v.id,
          version_number: v.version_number,
          status: v.status,
          created_at: v.created_at,
        }));
      res.json(versions);
    } catch (err) {
      next(err);
    }
  }
);

app.get(
  "/api/v1/workflows/:workflowId/versions/:versionId/graph",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const workflow = getWorkflowForTenant(
        req.currentUser!.tenant_id,
        String(req.params.workflowId)
      );
      const versionId = String(req.params.versionId);
      const version = workflowVersions.get(versionId);
      if (!version || version.workflow_id !== workflow.id) {
        throw new HttpError(404, "Version not found");
      }
      const graph = loadRelationalGraph(version.id);
      res.json({
        version_id: version.id,
        version_number: version.version_number,
        status: version.status,
        graph,
      });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  "/api/v1/workflows/:workflowId/versions/:versionId/publish",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const workflow = getWorkflowForTenant(
        req.currentUser!.tenant_id,
        String(req.params.workflowId)
      );
      const versionId = String(req.params.versionId);
      const version = workflowVersions.get(versionId);
      if (!version || version.workflow_id !== workflow.id) {
        throw new HttpError(404, "Version not found");
      }
      if (workflow.status === "archived") {
        throw new HttpError(409, "Cannot publish an archived workflow");
      }
      if (version.status !== "draft") {
        throw new HttpError(409, "Only draft versions can be published");
      }

      const graph = loadRelationalGraph(version.id);
      version.graph = graph;
      validateWorkflowGraph(graph.nodes, graph.edges);

      for (const prev of workflowVersions.values()) {
        if (prev.workflow_id === workflow.id && prev.status === "published") {
          prev.status = "superseded";
        }
      }

      version.status = "published";
      workflow.status = "published";
      workflow.updated_at = nowIso();

      res.json({
        version_id: version.id,
        version_number: version.version_number,
        status: version.status,
      });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  "/api/v1/workflows/:workflowId/versions/:versionId/rollback",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const workflow = getWorkflowForTenant(
        req.currentUser!.tenant_id,
        String(req.params.workflowId)
      );
      const versionId = String(req.params.versionId);
      const target = workflowVersions.get(versionId);
      if (!target || target.workflow_id !== workflow.id) {
        throw new HttpError(404, "Version not found");
      }
      if (target.status !== "published" && target.status !== "superseded") {
        throw new HttpError(400, "Only previously published versions can be restored");
      }
      if (workflow.status === "archived") {
        throw new HttpError(409, "Cannot rollback an archived workflow");
      }

      const latest = getLatestVersion(workflow.id);
      if (latest && latest.status === "draft") {
        throw new HttpError(409, "An existing draft must be published or resolved first");
      }

      const newVersion: WorkflowVersion = {
        id: crypto.randomUUID(),
        workflow_id: workflow.id,
        version_number: getNextVersionNumber(workflow.id),
        graph: structuredClone(target.graph),
        status: "draft",
        created_at: nowIso(),
      };
      workflowVersions.set(newVersion.id, newVersion);
      copyVersionGraph(target, newVersion);

      res.json({
        version_id: newVersion.id,
        version_number: newVersion.version_number,
        status: newVersion.status,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// Executions
// ---------------------------------------------------------------------------

app.post(
  "/api/v1/workflows/:workflowId/execute",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.currentUser!;
      let idempotencyKey = req.header("Idempotency-Key") ?? null;
      if (idempotencyKey !== null) {
        idempotencyKey = idempotencyKey.trim();
        if (!idempotencyKey) {
          throw new HttpError(400, "Idempotency-Key cannot be empty");
        }
        if (idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
          throw new HttpError(400, "Idempotency-Key exceeds maximum length");
        }
      }

      const workflow = getWorkflowForTenant(
        user.tenant_id,
        String(req.params.workflowId)
      );
      if (workflow.status !== "published") {
        throw new HttpError(400, "Only published workflows can be executed");
      }

      const payload =
        req.body &&
        typeof req.body.payload === "object" &&
        req.body.payload !== null &&
        !Array.isArray(req.body.payload)
          ? (req.body.payload as Record<string, unknown>)
          : {};

      const execution = await startExecution(workflow, payload, idempotencyKey);
      res.json(formatExecutionResponse(execution));
    } catch (err) {
      next(err);
    }
  }
);

app.get(
  "/api/v1/workflows/:workflowId/executions",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.currentUser!;
      const workflow = getWorkflowForTenant(
        user.tenant_id,
        String(req.params.workflowId)
      );
      const skip = Math.max(0, Number(req.query.skip ?? 0) || 0);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 20) || 20));
      const statusFilter =
        typeof req.query.status === "string" ? req.query.status : undefined;

      const list = Array.from(workflowExecutions.values())
        .filter(
          (e) =>
            e.workflow_id === workflow.id &&
            e.tenant_id === user.tenant_id &&
            (!statusFilter || e.status === statusFilter)
        )
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(skip, skip + limit)
        .map(formatExecutionResponse);

      res.json(list);
    } catch (err) {
      next(err);
    }
  }
);

app.get(
  "/api/v1/workflows/:workflowId/executions/:executionId",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.currentUser!;
      const workflowId = String(req.params.workflowId);
      const executionId = String(req.params.executionId);
      const execution = workflowExecutions.get(executionId);
      if (
        !execution ||
        execution.workflow_id !== workflowId ||
        execution.tenant_id !== user.tenant_id
      ) {
        throw new HttpError(404, "Execution not found");
      }

      const nodes = Array.from(nodeExecutions.values())
        .filter((n) => n.execution_id === execution.id)
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((n) => {
          const wfNode = workflowNodes.get(n.node_id);
          return {
            ...n,
            node_name: wfNode?.name ?? null,
            node_type: wfNode?.node_type ?? null,
          };
        });

      res.json({
        ...formatExecutionResponse(execution),
        trigger_payload: execution.trigger_payload,
        execution_context: execution.execution_context,
        node_executions: nodes,
      });
    } catch (err) {
      next(err);
    }
  }
);

app.get(
  "/api/v1/workflows/:workflowId/executions/:executionId/nodes",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.currentUser!;
      const workflowId = String(req.params.workflowId);
      const executionId = String(req.params.executionId);
      const execution = workflowExecutions.get(executionId);
      if (
        !execution ||
        execution.workflow_id !== workflowId ||
        execution.tenant_id !== user.tenant_id
      ) {
        throw new HttpError(404, "Execution not found");
      }

      const nodes = Array.from(nodeExecutions.values())
        .filter((n) => n.execution_id === execution.id)
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((n) => {
          const wfNode = workflowNodes.get(n.node_id);
          return {
            ...n,
            node_name: wfNode?.name ?? null,
            node_type: wfNode?.node_type ?? null,
          };
        });
      res.json(nodes);
    } catch (err) {
      next(err);
    }
  }
);

app.get("/api/v1/executions", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.currentUser!;
  const skip = Math.max(Number(req.query.skip ?? 0) || 0, 0);
  const limit = Math.min(Math.max(Number(req.query.limit ?? 20) || 20, 1), 100);
  const statusFilter = typeof req.query.status === "string" && req.query.status.trim()
    ? req.query.status.trim()
    : null;
  const workflowFilter = typeof req.query.workflow_id === "string" && req.query.workflow_id.trim()
    ? req.query.workflow_id.trim()
    : null;

  const list = Array.from(workflowExecutions.values())
    .filter((ex) => {
      if (ex.tenant_id !== user.tenant_id) return false;
      if (statusFilter && ex.status !== statusFilter) return false;
      if (workflowFilter && ex.workflow_id !== workflowFilter) return false;
      return true;
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(skip, skip + limit)
    .map(formatExecutionResponse);

  res.json(list);
});

// ---------------------------------------------------------------------------
// AI Workflow Generation
// ---------------------------------------------------------------------------

app.post(
  "/api/v1/workflows/:workflowId/ai-generate",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.currentUser!;
      const workflow = getWorkflowForTenant(
        user.tenant_id,
        String(req.params.workflowId)
      );
      if (workflow.status === "archived") {
        throw new HttpError(409, "Cannot generate a graph for an archived workflow");
      }
      const description =
        typeof req.body?.description === "string" ? req.body.description.trim() : "";
      if (description.length < 20 || description.length > 10_000) {
        throw new HttpError(
          400,
          "description must be between 20 and 10000 characters"
        );
      }

      const result = await generateWorkflowGraph(workflow, description);
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

app.get("/api/v1/tasks/my", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.currentUser!;
  const list = Array.from(tasks.values())
    .filter((t) => t.tenant_id === user.tenant_id && t.assigned_to === user.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(formatTaskResponse);
  res.json(list);
});

app.get(
  "/api/v1/tasks/:taskId",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.currentUser!;
      const task = tasks.get(String(req.params.taskId));
      if (!task || task.tenant_id !== user.tenant_id) {
        throw new HttpError(404, "Task not found");
      }
      if (task.assigned_to !== user.id && user.role !== "admin") {
        throw new HttpError(403, "Not authorized to access this task");
      }
      res.json(formatTaskResponse(task));
    } catch (err) {
      next(err);
    }
  }
);

async function handleTaskDecision(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
  decision: "completed" | "rejected"
): Promise<void> {
  try {
    const user = req.currentUser!;
    const task = tasks.get(String(req.params.taskId));
    if (!task || task.tenant_id !== user.tenant_id) {
      throw new HttpError(404, "Task not found");
    }
    if (task.assigned_to !== user.id && user.role !== "admin") {
      throw new HttpError(403, "Not authorized to process this task");
    }
    if (task.status !== "pending") {
      throw new HttpError(409, "Task has already been processed");
    }

    const execution = workflowExecutions.get(task.execution_id);
    if (!execution || execution.tenant_id !== user.tenant_id || execution.status !== "paused") {
      throw new HttpError(409, "Associated workflow execution is not paused");
    }

    const responseData = validateTaskResponse(task, req.body?.response_data ?? {});
    task.status = decision;
    task.response_data = responseData;
    task.completed_at = nowIso();

    createAuditLog({
      tenantId: user.tenant_id,
      userId: user.id,
      action: `task.${decision}`,
      resourceType: "task",
      resourceId: task.id,
      details: { execution_id: execution.id, response_data: responseData },
    });

    await resumeAfterTask(task, decision);
    res.json(formatTaskResponse(task));
  } catch (err) {
    next(err);
  }
}

app.post(
  "/api/v1/tasks/:taskId/complete",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    void handleTaskDecision(req, res, next, "completed");
  }
);

app.post(
  "/api/v1/tasks/:taskId/reject",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    void handleTaskDecision(req, res, next, "rejected");
  }
);

app.post(
  "/api/v1/tasks/:taskId/reassign",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.currentUser!;
      if (user.role !== "admin") {
        throw new HttpError(403, "Only tenant admins can reassign tasks");
      }
      const task = tasks.get(String(req.params.taskId));
      if (!task || task.tenant_id !== user.tenant_id) {
        throw new HttpError(404, "Task not found");
      }
      if (task.status !== "pending") {
        throw new HttpError(409, "Only pending tasks can be reassigned");
      }

      const newUserId =
        typeof req.body?.assigned_to === "string" ? req.body.assigned_to : "";
      const targetUser = users.get(newUserId);
      if (!targetUser || targetUser.tenant_id !== user.tenant_id || !targetUser.is_active) {
        throw new HttpError(
          400,
          "Target user does not exist, is inactive, or belongs to another tenant"
        );
      }

      const prevAssignee = task.assigned_to;
      task.assigned_to = targetUser.id;
      createAuditLog({
        tenantId: user.tenant_id,
        userId: user.id,
        action: "task.reassigned",
        resourceType: "task",
        resourceId: task.id,
        details: { previous_assignee: prevAssignee, new_assignee: targetUser.id },
      });

      res.json(formatTaskResponse(task));
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// Tenant Settings
// ---------------------------------------------------------------------------

app.get(
  "/api/v1/tenant",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const tenant = tenants.get(req.currentUser!.tenant_id);
      if (!tenant) {
        throw new HttpError(404, "Tenant not found");
      }
      res.json({
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        timezone: tenant.timezone,
        is_active: tenant.is_active,
        created_at: tenant.created_at,
      });
    } catch (err) {
      next(err);
    }
  }
);

app.get(
  "/api/v1/tenant/settings",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const settings = getOrCreateTenantSettings(req.currentUser!.tenant_id);
      const tenant = tenants.get(req.currentUser!.tenant_id);
      if (!tenant) {
        throw new HttpError(404, "Tenant not found");
      }
      res.json({
        tenant_id: settings.tenant_id,
        rate_limit_ceiling: settings.rate_limit_ceiling,
        timezone: tenant.timezone,
        created_at: settings.created_at,
        updated_at: settings.updated_at,
      });
    } catch (err) {
      next(err);
    }
  }
);

app.patch(
  "/api/v1/tenant/settings",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.currentUser!;
      if (user.role !== "admin") {
        throw new HttpError(403, "Only tenant administrators can update settings");
      }
      const tenant = tenants.get(user.tenant_id);
      if (!tenant) {
        throw new HttpError(404, "Tenant not found");
      }

      const ceiling = req.body?.rate_limit_ceiling;
      const rawTimezone = req.body?.timezone;

      if (ceiling === undefined && rawTimezone === undefined) {
        throw new HttpError(400, "At least one setting field must be provided");
      }

      const details: Record<string, unknown> = {};
      const settings = getOrCreateTenantSettings(user.tenant_id);

      if (ceiling !== undefined) {
        if (
          typeof ceiling !== "number" ||
          !Number.isInteger(ceiling) ||
          ceiling < 1 ||
          ceiling > 10_000
        ) {
          throw new HttpError(400, "rate_limit_ceiling must be an integer between 1 and 10000");
        }
        settings.rate_limit_ceiling = ceiling;
        details.rate_limit_ceiling = ceiling;
      }

      if (rawTimezone !== undefined) {
        if (typeof rawTimezone !== "string" || !rawTimezone.trim() || rawTimezone.trim().length > 50) {
          throw new HttpError(400, "timezone must be a valid IANA timezone string");
        }
        const cleanedTz = rawTimezone.trim();
        try {
          Intl.DateTimeFormat(undefined, { timeZone: cleanedTz });
        } catch {
          throw new HttpError(400, `Invalid IANA timezone: ${cleanedTz}`);
        }
        tenant.timezone = cleanedTz;
        tenant.updated_at = nowIso();
        details.timezone = cleanedTz;
      }

      settings.updated_at = nowIso();

      createAuditLog({
        tenantId: user.tenant_id,
        userId: user.id,
        action: "tenant_settings_updated",
        resourceType: "tenant_settings",
        resourceId: user.tenant_id,
        details,
      });

      res.json({
        tenant_id: settings.tenant_id,
        rate_limit_ceiling: settings.rate_limit_ceiling,
        timezone: tenant.timezone,
        created_at: settings.created_at,
        updated_at: settings.updated_at,
      });
    } catch (err) {
      next(err);
    }
  }
);

app.get("/api/v1/audit-logs", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.currentUser!;
  const skip = Math.max(Number(req.query.skip ?? 0) || 0, 0);
  const limit = Math.min(Math.max(Number(req.query.limit ?? 50) || 50, 1), 100);
  const actionFilter = typeof req.query.action === "string" && req.query.action.trim()
    ? req.query.action.trim()
    : null;
  const resourceFilter =
    typeof req.query.resource_type === "string" && req.query.resource_type.trim()
      ? req.query.resource_type.trim()
      : null;

  const list = auditLogs
    .filter((entry) => {
      if (entry.tenant_id !== user.tenant_id) return false;
      if (actionFilter && entry.action !== actionFilter) return false;
      if (resourceFilter && entry.resource_type !== resourceFilter) return false;
      return true;
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(skip, skip + limit);

  res.json(list);
});

app.post(
  "/api/v1/tenant/settings/rotate-webhook-secret",
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.currentUser!;
      if (user.role !== "admin") {
        throw new HttpError(
          403,
          "Only tenant administrators can rotate webhook secrets"
        );
      }
      const settings = getOrCreateTenantSettings(user.tenant_id);
      const newSecret = generateSecret(36);
      settings.webhook_signing_secret = newSecret;
      settings.updated_at = nowIso();

      createAuditLog({
        tenantId: user.tenant_id,
        userId: user.id,
        action: "webhook_secret_rotated",
        resourceType: "tenant_settings",
        resourceId: user.tenant_id,
      });

      res.json({
        message: "Webhook signing secret rotated successfully",
        webhook_signing_secret: newSecret,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// Public Webhooks
// ---------------------------------------------------------------------------

app.post(
  "/api/v1/webhooks/:tenantId/:workflowId",
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const tenantId = String(req.params.tenantId);
      const workflowId = String(req.params.workflowId);
      const mode = req.query.mode === "async" ? "async" : "sync";

      const timestamp = req.header("X-MINT-Timestamp");
      const signature = req.header("X-MINT-Signature");
      const rawIdempotencyKey = req.header("Idempotency-Key");

      if (!timestamp) {
        throw new HttpError(401, "Missing X-MINT-Timestamp header");
      }
      if (!signature) {
        throw new HttpError(401, "Missing X-MINT-Signature header");
      }
      if (!rawIdempotencyKey || !rawIdempotencyKey.trim()) {
        throw new HttpError(400, "A non-empty Idempotency-Key header is required");
      }
      const idempotencyKey = rawIdempotencyKey.trim();
      if (idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
        throw new HttpError(400, "Idempotency-Key exceeds the maximum allowed length");
      }

      const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
      if (rawBody.length > MAX_BODY_SIZE) {
        throw new HttpError(413, "Webhook payload exceeds the 1 MB limit");
      }

      if (typeof req.body !== "object" || req.body === null || Array.isArray(req.body)) {
        throw new HttpError(400, "Webhook payload must be a JSON object");
      }
      const payload = req.body as Record<string, unknown>;

      const tenant = tenants.get(tenantId);
      if (!tenant || !tenant.is_active) {
        throw new HttpError(404, "Tenant not found");
      }

      const workflow = workflows.get(workflowId);
      if (!workflow || workflow.tenant_id !== tenantId) {
        throw new HttpError(404, "Workflow not found");
      }
      if (workflow.status !== "published") {
        throw new HttpError(409, "Only published workflows can be triggered");
      }
      if (workflow.trigger_type !== "api") {
        throw new HttpError(400, "This workflow does not support API triggers");
      }

      const settings = getOrCreateTenantSettings(tenantId);
      if (!settings.webhook_signing_secret) {
        throw new HttpError(503, "Webhook signing is not configured for this tenant");
      }

      if (
        !verifyWebhookSignature(
          timestamp,
          signature,
          rawBody,
          settings.webhook_signing_secret
        )
      ) {
        throw new HttpError(401, "Invalid or expired webhook signature");
      }

      const existing = findExistingExecution(tenantId, workflowId, idempotencyKey);
      if (existing) {
        res.status(200).json({
          execution_id: existing.id,
          workflow_id: existing.workflow_id,
          status: existing.status,
          error_message: existing.error_message,
          idempotent_replay: true,
        });
        return;
      }

      const limitResult = checkRateLimit(tenantId, settings.rate_limit_ceiling);
      if (!limitResult.allowed) {
        throw new HttpError(429, "Webhook rate limit exceeded", {
          "Retry-After": String(limitResult.retryAfter),
        });
      }

      if (mode === "async") {
        const publishedVersion = getPublishedVersion(workflowId);
        if (!publishedVersion) {
          throw new HttpError(409, "No published workflow version found");
        }

        const ts = nowIso();
        const execution: WorkflowExecution = {
          id: crypto.randomUUID(),
          tenant_id: tenantId,
          workflow_id: workflowId,
          workflow_version_id: publishedVersion.id,
          status: "queued",
          trigger_payload: structuredClone(payload),
          execution_context: structuredClone(payload),
          idempotency_key: idempotencyKey,
          error_message: null,
          started_at: null,
          completed_at: null,
          created_at: ts,
        };
        workflowExecutions.set(execution.id, execution);

        const outboxEvent: OutboxEvent = {
          id: crypto.randomUUID(),
          tenant_id: tenantId,
          execution_id: execution.id,
          event_type: "workflow.execute",
          payload: { tenant_id: tenantId, execution_id: execution.id },
          status: "pending",
          attempts: 0,
          created_at: ts,
        };
        outboxEvents.push(outboxEvent);

        createAuditLog({
          tenantId,
          action: "workflow.execution.queued",
          resourceType: "workflow_execution",
          resourceId: execution.id,
          details: { workflow_id: workflowId, mode: "async", idempotency_key: idempotencyKey },
        });

        // Dispatch inline asynchronously in place of Celery worker + Redis broker.
        queueMicrotask(async () => {
          execution.status = "running";
          execution.started_at = nowIso();
          outboxEvent.status = "dispatched";
          outboxEvent.attempts = 1;
          const { runWorkflow } = await import("./src/executionService.js");
          await runWorkflow(execution, publishedVersion);
        });

        res.status(202).json({
          execution_id: execution.id,
          workflow_id: execution.workflow_id,
          status: execution.status,
          error_message: execution.error_message,
          idempotent_replay: false,
        });
        return;
      }

      const execution = await startExecution(workflow, payload, idempotencyKey);
      createAuditLog({
        tenantId,
        action: "workflow.execution.started",
        resourceType: "workflow_execution",
        resourceId: execution.id,
        details: { workflow_id: workflowId, mode: "sync", idempotency_key: idempotencyKey },
      });

      res.status(200).json({
        execution_id: execution.id,
        workflow_id: execution.workflow_id,
        status: execution.status,
        error_message: execution.error_message,
        idempotent_replay: false,
      });
    } catch (err) {
      next(err);
    }
  }
);

// Serve built React frontend when available, otherwise mount Vite middleware for dev / localhost.
const __serverDir = path.dirname(fileURLToPath(import.meta.url));
const frontendDistCandidates = [
  path.resolve(__serverDir, "frontend/dist"),
  path.resolve(__serverDir, "../frontend/dist"),
];
const frontendConfigCandidates = [
  path.resolve(__serverDir, "frontend/vite.config.ts"),
  path.resolve(__serverDir, "../frontend/vite.config.ts"),
];

const PORT = Number(process.env.PORT ?? 3000);

async function startServer(): Promise<void> {
  const frontendDist = frontendDistCandidates.find((dir) =>
    fs.existsSync(path.join(dir, "index.html"))
  );

  if (frontendDist) {
    app.use(express.static(frontendDist));
    app.get(/^(?!\/api(?:\/|$)|\/health(?:\/|$)).*/, (_req: Request, res: Response) => {
      res.sendFile(path.join(frontendDist, "index.html"));
    });
  } else {
    const configFile = frontendConfigCandidates.find((file) => fs.existsSync(file));
    if (configFile) {
      const { createServer } = await import("vite");
      const vite = await createServer({
        configFile,
        appType: "spa",
        server: {
          middlewareMode: true,
        },
      });
      app.use(vite.middlewares);
    }
  }

  app.use(errorHandler);

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[MINT] Workflow Engine API listening on http://localhost:${PORT}`);
  });
}

void startServer();
