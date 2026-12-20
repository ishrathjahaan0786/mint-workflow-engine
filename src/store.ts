import crypto from "node:crypto";
import { generateSecret, hashPassword } from "./security.js";
import type {
  AuditLog,
  GraphData,
  NodeExecution,
  OutboxEvent,
  Task,
  Tenant,
  TenantSettings,
  User,
  Workflow,
  WorkflowEdge,
  WorkflowExecution,
  WorkflowNode,
  WorkflowVersion,
} from "./types.js";

// In-memory store replacing PostgreSQL + SQLAlchemy + RLS.
export const tenants = new Map<string, Tenant>();
export const tenantSettings = new Map<string, TenantSettings>();
export const users = new Map<string, User>();
export const workflows = new Map<string, Workflow>();
export const workflowVersions = new Map<string, WorkflowVersion>();
export const workflowNodes = new Map<string, WorkflowNode>();
export const workflowEdges = new Map<string, WorkflowEdge>();
export const workflowExecutions = new Map<string, WorkflowExecution>();
export const nodeExecutions = new Map<string, NodeExecution>();
export const tasks = new Map<string, Task>();
export const auditLogs: AuditLog[] = [];
export const outboxEvents: OutboxEvent[] = [];

export function nowIso(): string {
  return new Date().toISOString();
}

export function createAuditLog(params: {
  tenantId: string;
  userId?: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  details?: Record<string, unknown>;
}): AuditLog {
  const entry: AuditLog = {
    id: crypto.randomUUID(),
    tenant_id: params.tenantId,
    user_id: params.userId ?? null,
    action: params.action,
    resource_type: params.resourceType,
    resource_id: params.resourceId,
    details: params.details ?? {},
    created_at: nowIso(),
  };
  auditLogs.push(entry);
  return entry;
}

export function getOrCreateTenantSettings(tenantId: string): TenantSettings {
  let settings = tenantSettings.get(tenantId);
  if (!settings) {
    const ts = nowIso();
    settings = {
      tenant_id: tenantId,
      webhook_signing_secret: generateSecret(36),
      rate_limit_ceiling: 100,
      created_at: ts,
      updated_at: ts,
    };
    tenantSettings.set(tenantId, settings);
  }
  return settings;
}

function buildSeedGraph(workflowNumber: number, assignedTo: string): GraphData {
  const s = String(workflowNumber);
  const demoWebhookUrl =
    process.env.MINT_DEMO_WEBHOOK_URL?.trim() ||
    "https://demo-webhook.invalid/configure-env";
  return {
    nodes: [
      {
        node_key: `trigger_${s}`,
        node_type: "trigger",
        name: "API Trigger",
        config: { event: "api" },
        position_x: 100,
        position_y: 200,
      },
      {
        node_key: `condition_${s}`,
        node_type: "condition",
        name: "Check Request Amount",
        config: {
          conditions: [{ field: "amount", operator: ">", value: 1000 }],
          logic: "AND",
        },
        position_x: 350,
        position_y: 200,
      },
      {
        node_key: `webhook_${s}`,
        node_type: "webhook",
        name: "Notify External System",
        config: {
          method: "POST",
          url: demoWebhookUrl,
          headers: { "Content-Type": "application/json" },
          body: { event: "request_approved", amount: "{{amount}}" },
          timeout: 15,
          retries: 2,
        },
        position_x: 650,
        position_y: 100,
      },
      {
        node_key: `task_${s}`,
        node_type: "task",
        name: "Human Approval",
        config: {
          task_type: "approval",
          title: "Review workflow request",
          description: "Review the incoming request.",
          assigned_to: assignedTo,
          form_data: {
            fields: [
              {
                name: "decision",
                type: "select",
                required: true,
                options: ["approve", "reject"],
              },
            ],
          },
        },
        position_x: 650,
        position_y: 350,
      },
    ],
    edges: [
      {
        source_node_key: `trigger_${s}`,
        target_node_key: `condition_${s}`,
        branch_key: "default",
      },
      {
        source_node_key: `condition_${s}`,
        target_node_key: `webhook_${s}`,
        branch_key: "true",
      },
      {
        source_node_key: `condition_${s}`,
        target_node_key: `task_${s}`,
        branch_key: "false",
      },
      {
        source_node_key: `webhook_${s}`,
        target_node_key: `task_${s}`,
        branch_key: "success",
      },
    ],
  };
}

function insertGraphForVersion(versionId: string, graph: GraphData): void {
  const keyToId = new Map<string, string>();
  const ts = nowIso();

  for (const n of graph.nodes) {
    const id = crypto.randomUUID();
    workflowNodes.set(id, {
      id,
      workflow_version_id: versionId,
      node_key: n.node_key,
      node_type: n.node_type,
      name: n.name,
      config: structuredClone(n.config),
      position_x: n.position_x,
      position_y: n.position_y,
      created_at: ts,
    });
    keyToId.set(n.node_key, id);
  }

  for (const e of graph.edges) {
    const sourceId = keyToId.get(e.source_node_key);
    const targetId = keyToId.get(e.target_node_key);
    if (!sourceId || !targetId) continue;
    const id = crypto.randomUUID();
    workflowEdges.set(id, {
      id,
      workflow_version_id: versionId,
      source_node_id: sourceId,
      target_node_id: targetId,
      branch_key: e.branch_key,
    });
  }
}

export function loadRelationalGraph(versionId: string): GraphData {
  const nodes = Array.from(workflowNodes.values())
    .filter((n) => n.workflow_version_id === versionId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  const idToKey = new Map<string, string>();
  for (const n of nodes) {
    idToKey.set(n.id, n.node_key);
  }

  const edges = Array.from(workflowEdges.values()).filter(
    (e) => e.workflow_version_id === versionId
  );

  return {
    nodes: nodes.map((n) => ({
      node_key: n.node_key,
      node_type: n.node_type,
      name: n.name,
      config: structuredClone(n.config),
      position_x: n.position_x,
      position_y: n.position_y,
    })),
    edges: edges.map((e) => ({
      source_node_key: idToKey.get(e.source_node_id) ?? "",
      target_node_key: idToKey.get(e.target_node_id) ?? "",
      branch_key: e.branch_key,
    })),
  };
}

export function replaceVersionGraph(version: WorkflowVersion, graph: GraphData): void {
  for (const [id, edge] of workflowEdges.entries()) {
    if (edge.workflow_version_id === version.id) {
      workflowEdges.delete(id);
    }
  }
  for (const [id, node] of workflowNodes.entries()) {
    if (node.workflow_version_id === version.id) {
      workflowNodes.delete(id);
    }
  }
  insertGraphForVersion(version.id, graph);
  version.graph = structuredClone(graph);
}

export function copyVersionGraph(sourceVersion: WorkflowVersion, targetVersion: WorkflowVersion): void {
  const graph = loadRelationalGraph(sourceVersion.id);
  replaceVersionGraph(targetVersion, graph);
}

// Seed matching backend/scripts/seed.py with deterministic IDs for easy testing.
export const SEEDED_TENANT_IDS = {
  alpha: "11111111-1111-4111-8111-111111111111",
  beta: "22222222-2222-4222-8222-222222222222",
} as const;

let seeded = false;
export function seedStore(): void {
  if (seeded) return;
  seeded = true;

  const seedTenants = [
    {
      id: SEEDED_TENANT_IDS.alpha,
      name: "Tenant Alpha",
      slug: "tenant-alpha",
      users: [
        {
          id: "11111111-1111-4111-8111-000000000001",
          name: "Alpha Admin",
          email: "admin@alpha.local",
          password: "AlphaDemo@123",
          role: "admin" as const,
        },
        {
          id: "11111111-1111-4111-8111-000000000002",
          name: "Alpha Member",
          email: "member@alpha.local",
          password: "AlphaDemo@123",
          role: "member" as const,
        },
      ],
    },
    {
      id: SEEDED_TENANT_IDS.beta,
      name: "Tenant Beta",
      slug: "tenant-beta",
      users: [
        {
          id: "22222222-2222-4222-8222-000000000001",
          name: "Beta Admin",
          email: "admin@beta.local",
          password: "BetaDemo@123",
          role: "admin" as const,
        },
        {
          id: "22222222-2222-4222-8222-000000000002",
          name: "Beta Member",
          email: "member@beta.local",
          password: "BetaDemo@123",
          role: "member" as const,
        },
      ],
    },
  ];

  const ts = nowIso();
  for (const t of seedTenants) {
    tenants.set(t.id, {
      id: t.id,
      name: t.name,
      slug: t.slug,
      timezone: "UTC",
      is_active: true,
      created_at: ts,
      updated_at: ts,
    });

    getOrCreateTenantSettings(t.id);

    let adminId = "";
    for (const u of t.users) {
      users.set(u.id, {
        id: u.id,
        tenant_id: t.id,
        name: u.name,
        email: u.email,
        password_hash: hashPassword(u.password),
        role: u.role,
        is_active: true,
        created_at: ts,
        updated_at: ts,
      });
      if (u.role === "admin") adminId = u.id;
    }

    for (const wfNum of [1, 2]) {
      const wfId = crypto.randomUUID();
      workflows.set(wfId, {
        id: wfId,
        tenant_id: t.id,
        name: `${t.name} Demo Workflow ${wfNum}`,
        description:
          "Demonstration workflow containing API trigger, condition, outbound webhook and human task nodes.",
        status: "published",
        trigger_type: "api",
        webhook_slug: `${t.slug}-demo-${wfNum}`,
        created_by: adminId,
        created_at: ts,
        updated_at: ts,
      });

      const versionId = crypto.randomUUID();
      const graph = buildSeedGraph(wfNum, adminId);
      workflowVersions.set(versionId, {
        id: versionId,
        workflow_id: wfId,
        version_number: 1,
        graph,
        status: "published",
        created_at: ts,
      });
      insertGraphForVersion(versionId, graph);
    }
  }
}
