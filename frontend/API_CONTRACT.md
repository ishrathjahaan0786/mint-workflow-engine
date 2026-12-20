# MINT Backend API Contract

Documented directly from the FastAPI backend (`backend/app/api/v1/*.py`, `backend/app/schemas/*.py`).

Base prefix: `/api/v1` (except `GET /health`).
Auth header: `Authorization: Bearer <access_token>`.
All tenant-scoped queries enforce tenant isolation server-side via JWT `tenant_id` and PostgreSQL RLS.
Note: The root-level Express server (`server.ts`) is an **in-memory preview mirror only** for the AI Studio Node environment — it is NOT the authoritative FastAPI + PostgreSQL + Celery + Redis backend.

## Health

- `GET /health`
  - Response `200`: `{ "status": "ok", "service": "workflow-engine-api" }`

## Authentication (`/api/v1/auth`)

- `POST /api/v1/auth/login`
  - Request: `{ "tenant_id": "uuid", "email": "string", "password": "string" }`
  - Response `200`: `{ "access_token": "jwt", "token_type": "bearer" }`
  - Errors: `401 Invalid credentials`
- `GET /api/v1/auth/me` (Auth required)
  - Response `200`: `{ "id": "uuid", "tenant_id": "uuid", "name": "string", "email": "string", "role": "admin | member" }`
  - Errors: `401 Invalid or expired authentication token`

## Workflows (`/api/v1/workflows`)

All endpoints require Bearer auth.

- `POST /api/v1/workflows`
  - Request: `{ "name": "string (1..150)", "description": "string | null", "trigger_type": "api" }`
  - Response `201`: `WorkflowResponse`
- `GET /api/v1/workflows`
  - Response `200`: `WorkflowResponse[]` (ordered by `created_at` desc)
- `GET /api/v1/workflows/{workflow_id}`
  - Response `200`: `WorkflowResponse`
  - Errors: `404 Workflow not found`
- `PATCH /api/v1/workflows/{workflow_id}`
  - Request: `{ "name"?: "string", "description"?: "string | null" }`
  - Response `200`: `WorkflowResponse`
  - Errors: `404`, `409 Archived workflows cannot be updated`
- `PATCH /api/v1/workflows/{workflow_id}/archive`
  - Response `200`: `WorkflowResponse`
- `DELETE /api/v1/workflows/{workflow_id}` *(added in remediation)*
  - Safe soft-delete: delegates to `archive_workflow()` (`status = "archived"`), preserving executions and audit logs.
  - Response `200`: `WorkflowResponse`
- `POST /api/v1/workflows/{workflow_id}/duplicate`
  - Response `201`: `WorkflowResponse`

`WorkflowResponse`:
```json
{
  "id": "uuid",
  "tenant_id": "uuid",
  "name": "string",
  "description": "string | null",
  "status": "draft | published | archived",
  "trigger_type": "string",
  "webhook_slug": "string | null",
  "created_by": "uuid | null",
  "created_at": "iso-datetime",
  "updated_at": "iso-datetime"
}
```

## Workflow Graph (`/api/v1/workflows/{workflow_id}/graph`)

- `PUT /api/v1/workflows/{workflow_id}/graph` (Auth required)
  - Request:
    ```json
    {
      "nodes": [
        {
          "node_key": "string (1..100)",
          "node_type": "trigger | condition | webhook | task",
          "name": "string (1..150)",
          "config": {},
          "position_x": 0,
          "position_y": 0
        }
      ],
      "edges": [
        {
          "source_node_key": "string",
          "target_node_key": "string",
          "branch_key": "default | true | false | success | failure | completed | rejected"
        }
      ]
    }
    ```
  - Response `200`: `{ "version_id": "uuid", "version_number": 1, "status": "draft", "graph": { "nodes": [...], "edges": [...] } }`
  - Errors: `400` graph validation error, `404` no editable draft version found

### Validation Rules (`graph_validator.py`)

- Node types: `trigger`, `condition`, `webhook`, `task`
- Exactly one `trigger` node, with zero incoming edges
- Unique non-empty `node_key` per node
- All nodes reachable from trigger; no cycles; no self-edges
- Allowed outgoing branch keys:
  - `trigger`: `default`
  - `condition`: `true`, `false` (if any outgoing edge exists, both must be defined)
  - `webhook`: `success`, `failure`
  - `task`: `completed`, `rejected`
- Condition operators: `==`, `!=`, `>`, `>=`, `<`, `<=`, `contains`, `starts_with`, `is_empty`
- Condition logic: `AND`, `OR`
- Webhook methods: `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `timeout_seconds`/`timeout` in `(0, 60]`

## Workflow Versions (`/api/v1/workflows/{workflow_id}/versions`)

- `POST /api/v1/workflows/{workflow_id}/versions/draft`
  - Response `200`: `{ "version_id": "uuid", "version_number": 2, "status": "draft" }`
  - Errors: `404`, `409` draft already exists or workflow archived
- `GET /api/v1/workflows/{workflow_id}/versions`
  - Response `200`: `[{ "id": "uuid", "version_number": 1, "status": "draft | published | superseded", "created_at": "iso-datetime" }]`
- `GET /api/v1/workflows/{workflow_id}/versions/{version_id}/graph` *(added in remediation)*
  - Response `200`: `WorkflowGraphResponse` (`version_id`, `version_number`, `status`, `graph`) loaded from relational `workflow_nodes` / `workflow_edges`.
- `POST /api/v1/workflows/{workflow_id}/versions/{version_id}/publish`
  - Response `200`: `{ "version_id": "uuid", "version_number": 1, "status": "published" }`
  - Errors: `400` graph validation failed, `404`, `409`
- `POST /api/v1/workflows/{workflow_id}/versions/{version_id}/rollback`
  - Response `200`: `{ "version_id": "uuid", "version_number": 3, "status": "draft" }`
  - Errors: `400`, `404`, `409`

## Executions (`/api/v1/workflows/{workflow_id}` & `/api/v1/executions`)

- `POST /api/v1/workflows/{workflow_id}/execute`
  - Optional header: `Idempotency-Key` (max 255 chars)
  - Request: `{ "payload": {} }`
  - Response `200`: `ExecutionResponse`
- `GET /api/v1/executions?skip=0&limit=20&status=...&workflow_id=...` *(added in remediation)*
  - Tenant-scoped paginated global execution listing.
  - Response `200`: `ExecutionResponse[]`
- `GET /api/v1/workflows/{workflow_id}/executions?skip=0&limit=20&status=...`
  - Response `200`: `ExecutionResponse[]`
- `GET /api/v1/workflows/{workflow_id}/executions/{execution_id}`
  - Response `200`: `ExecutionDetailResponse` (includes `trigger_payload`, `execution_context`, `node_executions`)
- `GET /api/v1/workflows/{workflow_id}/executions/{execution_id}/nodes`
  - Response `200`: `NodeExecutionResponse[]` (now enriched with optional `node_name` and `node_type` via outer join on `workflow_nodes`)

## AI Workflow Generation

- `POST /api/v1/workflows/{workflow_id}/ai-generate`
  - Request: `{ "description": "string (20..10000)" }`
  - Response `200`:
    ```json
    {
      "success": true,
      "clarification_needed": false,
      "clarification_question": null,
      "message": "string",
      "version_id": "uuid | null",
      "version_number": 1,
      "graph": { "nodes": [], "edges": [] }
    }
    ```
  - Errors: `400` invalid description or generated graph, `409` archived workflow, `502` upstream AI error, `503` missing `GEMINI_API_KEY`

## Tasks (`/api/v1/tasks`)

- `GET /api/v1/tasks/my` -> `TaskResponse[]`
- `GET /api/v1/tasks/{task_id}` -> `TaskResponse` (`403` if neither assignee nor admin)
- `POST /api/v1/tasks/{task_id}/complete` -> Request `{ "response_data": {} }` -> `TaskResponse`
- `POST /api/v1/tasks/{task_id}/reject` -> Request `{ "response_data": {} }` -> `TaskResponse`
- `POST /api/v1/tasks/{task_id}/reassign` -> Admin only, Request `{ "assigned_to": "uuid" }` -> `TaskResponse`

## Users, Tenant & Audit Logs *(added in remediation)*

- `GET /api/v1/users?active_only=true&skip=0&limit=50`
  - Response `200`: `[{ "id": "uuid", "name": "string", "email": "string", "role": "admin | member", "is_active": true }]` (safe fields only, strictly scoped to authenticated tenant)
- `GET /api/v1/tenant`
  - Response `200`: `{ "id": "uuid", "name": "string", "slug": "string", "timezone": "UTC", "is_active": true, "created_at": "..." }` (current authenticated tenant only — never lists all tenants)
- `GET /api/v1/tenant/settings` -> `{ "tenant_id": "uuid", "rate_limit_ceiling": 100, "timezone": "UTC", "created_at": "...", "updated_at": "..." }`
- `PATCH /api/v1/tenant/settings` (Admin only) -> Request `{ "rate_limit_ceiling"?: 1..10000, "timezone"?: "IANA_TZ" }` (at least one field required; `timezone` validated via `zoneinfo.ZoneInfo` and persisted to `tenants.timezone`) -> `TenantSettingsResponse`
- `POST /api/v1/tenant/settings/rotate-webhook-secret` (Admin only) -> `{ "message": "...", "webhook_signing_secret": "..." }`
- `GET /api/v1/audit-logs?skip=0&limit=50&action=...&resource_type=...`
  - Response `200`: `AuditLogResponse[]` (tenant-scoped, newest first)

## Public Webhooks

- `POST /api/v1/webhooks/{tenant_id}/{workflow_id}?mode=sync|async`
  - Required headers: `X-MINT-Timestamp`, `X-MINT-Signature`, `Idempotency-Key`
  - Body: JSON object, max 1 MB
  - Response: `200` (sync or replay) or `202` (async)

## Remaining Limitations & Notes

1. `GET /api/v1/tasks/my` intentionally returns only tasks assigned to the authenticated user (personal inbox authorization rules preserved). No admin-wide task listing endpoint is exposed.
2. `DELETE /api/v1/workflows/{workflow_id}` performs a safe soft-delete (archives the workflow) rather than hard-deleting executions or audit logs.
3. No `GET /api/v1/tenants` listing endpoint exists (by design for multi-tenant isolation); login requires `tenant_id`, `email`, and `password`.
4. AI workflow generation returns HTTP `503` when `GEMINI_API_KEY` is not configured. Allowed `task_type` values are derived strictly from the requesting tenant's `tasks` table and `workflow_nodes` task configurations.
5. `backend/scripts/seed.py` requires `MINT_DEMO_WEBHOOK_URL` to be set to a valid public HTTPS endpoint (validated by `validate_webhook_url`).
6. The Express server (`server.ts`) at the repository root is only an in-memory preview mirror for AI Studio; it does not prove PostgreSQL RLS, Alembic migrations, Celery, or Redis behavior.
