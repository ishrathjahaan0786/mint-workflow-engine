export type NodeType = "trigger" | "condition" | "webhook" | "task";
export type WorkflowStatus = "draft" | "published" | "archived";
export type VersionStatus = "draft" | "published" | "superseded";
export type ExecutionStatus = "queued" | "running" | "paused" | "completed" | "failed";
export type NodeExecutionStatus = "running" | "waiting" | "completed" | "failed";
export type TaskStatus = "pending" | "completed" | "rejected";
export type UserRole = "admin" | "member";

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface TenantSettings {
  tenant_id: string;
  webhook_signing_secret: string;
  rate_limit_ceiling: number;
  created_at: string;
  updated_at: string;
}

export interface User {
  id: string;
  tenant_id: string;
  name: string;
  email: string;
  password_hash: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface NodeInput {
  node_key: string;
  node_type: NodeType | string;
  name: string;
  config?: Record<string, unknown>;
  position_x?: number;
  position_y?: number;
}

export interface EdgeInput {
  source_node_key: string;
  target_node_key: string;
  branch_key?: string;
}

export interface GraphData {
  nodes: Array<{
    node_key: string;
    node_type: string;
    name: string;
    config: Record<string, unknown>;
    position_x: number;
    position_y: number;
  }>;
  edges: Array<{
    source_node_key: string;
    target_node_key: string;
    branch_key: string;
  }>;
}

export interface Workflow {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  status: WorkflowStatus;
  trigger_type: string;
  webhook_slug: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkflowVersion {
  id: string;
  workflow_id: string;
  version_number: number;
  graph: GraphData;
  status: VersionStatus;
  created_at: string;
}

export interface WorkflowNode {
  id: string;
  workflow_version_id: string;
  node_key: string;
  node_type: string;
  name: string;
  config: Record<string, unknown>;
  position_x: number;
  position_y: number;
  created_at: string;
}

export interface WorkflowEdge {
  id: string;
  workflow_version_id: string;
  source_node_id: string;
  target_node_id: string;
  branch_key: string;
}

export interface WorkflowExecution {
  id: string;
  tenant_id: string;
  workflow_id: string;
  workflow_version_id: string;
  status: ExecutionStatus;
  trigger_payload: Record<string, unknown>;
  execution_context: Record<string, unknown>;
  idempotency_key: string | null;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface NodeExecution {
  id: string;
  execution_id: string;
  node_id: string;
  status: NodeExecutionStatus;
  input_data: Record<string, unknown>;
  output_data: Record<string, unknown>;
  error_message: string | null;
  attempt_number: number;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface Task {
  id: string;
  tenant_id: string;
  execution_id: string;
  node_execution_id: string;
  assigned_to: string | null;
  title: string;
  description: string | null;
  task_type: string;
  form_data: Record<string, unknown>;
  status: TaskStatus;
  response_data: Record<string, unknown>;
  created_at: string;
  completed_at: string | null;
}

export interface AuditLog {
  id: string;
  tenant_id: string;
  user_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface OutboxEvent {
  id: string;
  tenant_id: string;
  execution_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  status: "pending" | "dispatched" | "failed";
  attempts: number;
  created_at: string;
}

export interface AuthTokenPayload {
  sub: string;
  tenant_id: string;
  iat: number;
  exp: number;
}
