export type WorkflowStatus = "draft" | "published" | "archived";
export type VersionStatus = "draft" | "published" | "superseded";
export type ExecutionStatus = "queued" | "running" | "paused" | "completed" | "failed";
export type NodeExecutionStatus = "running" | "waiting" | "completed" | "failed";
export type TaskStatus = "pending" | "completed" | "rejected";
export type UserRole = "admin" | "member";
export type NodeType = "trigger" | "condition" | "webhook" | "task";

export type ConditionOperator =
  | "=="
  | "!="
  | ">"
  | ">="
  | "<"
  | "<="
  | "contains"
  | "starts_with"
  | "is_empty";

export interface LoginRequest {
  tenant_id: string;
  email: string;
  password: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
}

export interface UserProfile {
  id: string;
  tenant_id: string;
  name: string;
  email: string;
  role: UserRole;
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

export interface WorkflowNodePayload {
  node_key: string;
  node_type: NodeType;
  name: string;
  config: Record<string, unknown>;
  position_x: number;
  position_y: number;
}

export interface WorkflowEdgePayload {
  source_node_key: string;
  target_node_key: string;
  branch_key: string;
}

export interface WorkflowGraph {
  nodes: WorkflowNodePayload[];
  edges: WorkflowEdgePayload[];
}

export interface WorkflowGraphResponse {
  version_id: string;
  version_number: number;
  status: VersionStatus;
  graph: WorkflowGraph;
}

export interface WorkflowVersion {
  id: string;
  version_number: number;
  status: VersionStatus;
  created_at: string;
}

export interface VersionActionResponse {
  version_id: string;
  version_number: number;
  status: VersionStatus;
}

export interface ExecutionSummary {
  id: string;
  workflow_id: string;
  status: ExecutionStatus;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
}

export interface NodeExecutionRecord {
  id: string;
  execution_id: string;
  node_id: string;
  node_name?: string | null;
  node_type?: string | null;
  status: NodeExecutionStatus;
  input_data: Record<string, unknown>;
  output_data: Record<string, unknown>;
  error_message: string | null;
  attempt_number: number;
  started_at: string | null;
  completed_at: string | null;
}

export interface ExecutionDetail extends ExecutionSummary {
  trigger_payload: Record<string, unknown>;
  execution_context: Record<string, unknown>;
  node_executions: NodeExecutionRecord[];
}

export interface TaskFormField {
  name: string;
  type?: "string" | "number" | "boolean" | "array" | "object" | "select";
  required?: boolean;
  label?: string;
  description?: string;
  options?: Array<string | number | boolean>;
}

export interface TaskRecord {
  id: string;
  execution_id: string;
  assigned_to: string | null;
  title: string;
  description: string | null;
  task_type: string;
  form_data: {
    fields?: TaskFormField[];
    [key: string]: unknown;
  };
  status: TaskStatus;
  response_data: Record<string, unknown>;
  created_at: string;
  completed_at: string | null;
}

export interface TenantUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  is_active: boolean;
}

export interface TenantInfo {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  is_active: boolean;
  created_at: string;
}

export interface TenantSettings {
  tenant_id: string;
  rate_limit_ceiling: number;
  timezone?: string;
  created_at: string;
  updated_at: string;
}

export interface AuditLogEntry {
  id: string;
  tenant_id: string;
  user_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export interface WebhookSecretRotationResponse {
  message: string;
  webhook_signing_secret: string;
}

export interface AIWorkflowGenerateResponse {
  success: boolean;
  clarification_needed: boolean;
  clarification_question: string | null;
  message: string;
  version_id: string | null;
  version_number: number | null;
  graph: WorkflowGraph | null;
}
