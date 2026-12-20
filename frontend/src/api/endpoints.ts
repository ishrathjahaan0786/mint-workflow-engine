import { apiRequest } from "./client";
import type {
  AIWorkflowGenerateResponse,
  AuditLogEntry,
  ExecutionDetail,
  ExecutionSummary,
  LoginRequest,
  NodeExecutionRecord,
  TaskRecord,
  TenantInfo,
  TenantSettings,
  TenantUser,
  TokenResponse,
  UserProfile,
  VersionActionResponse,
  WebhookSecretRotationResponse,
  Workflow,
  WorkflowGraph,
  WorkflowGraphResponse,
  WorkflowVersion,
} from "../types/api";

export const api = {
  health: () => apiRequest<{ status: string; service: string }>("/health", { skipAuth: true }),

  auth: {
    login: (payload: LoginRequest) =>
      apiRequest<TokenResponse>("/api/v1/auth/login", {
        method: "POST",
        body: payload,
        skipAuth: true,
      }),
    me: () => apiRequest<UserProfile>("/api/v1/auth/me"),
  },

  users: {
    list: (params?: { active_only?: boolean; skip?: number; limit?: number }) => {
      const qs = new URLSearchParams();
      if (params?.active_only !== undefined) qs.set("active_only", String(params.active_only));
      if (params?.skip !== undefined) qs.set("skip", String(params.skip));
      if (params?.limit !== undefined) qs.set("limit", String(params.limit));
      const query = qs.toString();
      return apiRequest<TenantUser[]>(`/api/v1/users${query ? `?${query}` : ""}`);
    },
  },

  workflows: {
    list: () => apiRequest<Workflow[]>("/api/v1/workflows"),
    get: (workflowId: string) => apiRequest<Workflow>(`/api/v1/workflows/${workflowId}`),
    create: (payload: { name: string; description?: string | null; trigger_type?: string }) =>
      apiRequest<Workflow>("/api/v1/workflows", {
        method: "POST",
        body: payload,
      }),
    update: (workflowId: string, payload: { name?: string; description?: string | null }) =>
      apiRequest<Workflow>(`/api/v1/workflows/${workflowId}`, {
        method: "PATCH",
        body: payload,
      }),
    archive: (workflowId: string) =>
      apiRequest<Workflow>(`/api/v1/workflows/${workflowId}/archive`, {
        method: "PATCH",
      }),
    remove: (workflowId: string) =>
      apiRequest<Workflow>(`/api/v1/workflows/${workflowId}`, {
        method: "DELETE",
      }),
    duplicate: (workflowId: string) =>
      apiRequest<Workflow>(`/api/v1/workflows/${workflowId}/duplicate`, {
        method: "POST",
      }),
    saveGraph: (workflowId: string, graph: WorkflowGraph) =>
      apiRequest<WorkflowGraphResponse>(`/api/v1/workflows/${workflowId}/graph`, {
        method: "PUT",
        body: graph,
      }),
    listVersions: (workflowId: string) =>
      apiRequest<WorkflowVersion[]>(`/api/v1/workflows/${workflowId}/versions`),
    getVersionGraph: (workflowId: string, versionId: string) =>
      apiRequest<WorkflowGraphResponse>(
        `/api/v1/workflows/${workflowId}/versions/${versionId}/graph`
      ),
    createDraft: (workflowId: string) =>
      apiRequest<VersionActionResponse>(`/api/v1/workflows/${workflowId}/versions/draft`, {
        method: "POST",
      }),
    publishVersion: (workflowId: string, versionId: string) =>
      apiRequest<VersionActionResponse>(
        `/api/v1/workflows/${workflowId}/versions/${versionId}/publish`,
        { method: "POST" }
      ),
    rollbackVersion: (workflowId: string, versionId: string) =>
      apiRequest<VersionActionResponse>(
        `/api/v1/workflows/${workflowId}/versions/${versionId}/rollback`,
        { method: "POST" }
      ),
    execute: (
      workflowId: string,
      payload: Record<string, unknown>,
      idempotencyKey?: string
    ) =>
      apiRequest<ExecutionSummary>(`/api/v1/workflows/${workflowId}/execute`, {
        method: "POST",
        body: { payload },
        headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
      }),
    listExecutions: (
      workflowId: string,
      params?: { skip?: number; limit?: number; status?: string }
    ) => {
      const qs = new URLSearchParams();
      if (params?.skip !== undefined) qs.set("skip", String(params.skip));
      if (params?.limit !== undefined) qs.set("limit", String(params.limit));
      if (params?.status) qs.set("status", params.status);
      const query = qs.toString();
      return apiRequest<ExecutionSummary[]>(
        `/api/v1/workflows/${workflowId}/executions${query ? `?${query}` : ""}`
      );
    },
    getExecution: (workflowId: string, executionId: string) =>
      apiRequest<ExecutionDetail>(
        `/api/v1/workflows/${workflowId}/executions/${executionId}`
      ),
    getExecutionNodes: (workflowId: string, executionId: string) =>
      apiRequest<NodeExecutionRecord[]>(
        `/api/v1/workflows/${workflowId}/executions/${executionId}/nodes`
      ),
    aiGenerate: (workflowId: string, description: string) =>
      apiRequest<AIWorkflowGenerateResponse>(
        `/api/v1/workflows/${workflowId}/ai-generate`,
        {
          method: "POST",
          body: { description },
        }
      ),
  },

  tasks: {
    listMine: () => apiRequest<TaskRecord[]>("/api/v1/tasks/my"),
    get: (taskId: string) => apiRequest<TaskRecord>(`/api/v1/tasks/${taskId}`),
    complete: (taskId: string, responseData: Record<string, unknown>) =>
      apiRequest<TaskRecord>(`/api/v1/tasks/${taskId}/complete`, {
        method: "POST",
        body: { response_data: responseData },
      }),
    reject: (taskId: string, responseData: Record<string, unknown>) =>
      apiRequest<TaskRecord>(`/api/v1/tasks/${taskId}/reject`, {
        method: "POST",
        body: { response_data: responseData },
      }),
    reassign: (taskId: string, assignedTo: string) =>
      apiRequest<TaskRecord>(`/api/v1/tasks/${taskId}/reassign`, {
        method: "POST",
        body: { assigned_to: assignedTo },
      }),
  },

  executions: {
    list: (params?: {
      skip?: number;
      limit?: number;
      status?: string;
      workflow_id?: string;
    }) => {
      const qs = new URLSearchParams();
      if (params?.skip !== undefined) qs.set("skip", String(params.skip));
      if (params?.limit !== undefined) qs.set("limit", String(params.limit));
      if (params?.status) qs.set("status", params.status);
      if (params?.workflow_id) qs.set("workflow_id", params.workflow_id);
      const query = qs.toString();
      return apiRequest<ExecutionSummary[]>(`/api/v1/executions${query ? `?${query}` : ""}`);
    },
  },

  tenant: {
    get: () => apiRequest<TenantInfo>("/api/v1/tenant"),
  },

  settings: {
    get: () => apiRequest<TenantSettings>("/api/v1/tenant/settings"),
    update: (payload: { rate_limit_ceiling?: number; timezone?: string }) =>
      apiRequest<TenantSettings>("/api/v1/tenant/settings", {
        method: "PATCH",
        body: payload,
      }),
    rotateWebhookSecret: () =>
      apiRequest<WebhookSecretRotationResponse>(
        "/api/v1/tenant/settings/rotate-webhook-secret",
        { method: "POST" }
      ),
  },

  auditLogs: {
    list: (params?: {
      skip?: number;
      limit?: number;
      action?: string;
      resource_type?: string;
    }) => {
      const qs = new URLSearchParams();
      if (params?.skip !== undefined) qs.set("skip", String(params.skip));
      if (params?.limit !== undefined) qs.set("limit", String(params.limit));
      if (params?.action) qs.set("action", params.action);
      if (params?.resource_type) qs.set("resource_type", params.resource_type);
      const query = qs.toString();
      return apiRequest<AuditLogEntry[]>(`/api/v1/audit-logs${query ? `?${query}` : ""}`);
    },
  },
};
