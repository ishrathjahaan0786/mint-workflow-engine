# MINT

**Turn events into outcomes.**

![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.168.3-009688?logo=fastapi&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17%20%2B%20RLS-4169E1?logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7--alpine-DC382D?logo=redis&logoColor=white)
![Celery](https://img.shields.io/badge/Celery-5.7.0-37814A?logo=celery&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-4-06B6D4?logo=tailwindcss&logoColor=white)
![Gemini](https://img.shields.io/badge/Google%20Gemini-google--genai-4285F4)

MINT is a multi-tenant, AI-assisted workflow automation platform built to turn incoming API events and webhooks into reliable, auditable business outcomes.

- **Problem**: Teams often wire together brittle ad-hoc webhook scripts that lack version history, tenant isolation, human approval pauses, crash-safe retries, or execution visibility.
- **Solution**: MINT separates workflow authoring, immutable version publishing, transactional asynchronous execution, outbound HTTP delivery with SSRF safeguards, human-in-the-loop task pauses, and optional Gemini-assisted draft generation behind a strict PostgreSQL Row-Level Security (RLS) boundary.
- **Primary users**: Platform engineers, operations teams, and tenant administrators designing, governing, and auditing event-driven workflows.
- **Core capabilities**: Visual DAG builder, API/HMAC webhook triggering, conditional branching, outbound HTTPS webhooks, human approval tasks with pause/resume, transactional outbox + Celery execution, version rollback, audit logging, and tenant-scoped AI draft generation.

> **Repository runtime note**: The authoritative production architecture lives in [`backend/`](backend/) (FastAPI, PostgreSQL 17 with RLS, Redis 7, Celery 5) and [`frontend/`](frontend/) (React 19 + Vite). The root-level `server.ts` and `src/` files are an in-memory Node/Express preview mirror used only for lightweight sandbox previewing and do **not** run PostgreSQL RLS, Redis, or Celery.

---

## Table of Contents

- [B. Core Features](#b-core-features)
- [C. Technology Stack](#c-technology-stack)
- [D. System Architecture](#d-system-architecture)
- [E. Workflow Execution Lifecycle](#e-workflow-execution-lifecycle)
- [F. Multi-Tenant Architecture and Security](#f-multi-tenant-architecture-and-security)
- [G. Workflow Node Types](#g-workflow-node-types)
- [H. AI-Assisted Workflow Generation](#h-ai-assisted-workflow-generation)
- [I. Repository Structure](#i-repository-structure)
- [J. Database Overview](#j-database-overview)
- [K. API Overview](#k-api-overview)
- [L. Installation and Local Setup](#l-installation-and-local-setup)
- [M. Environment Variables](#m-environment-variables)
- [N. Testing](#n-testing)
- [O. Demonstration Workflow](#o-demonstration-workflow)
- [P. Known Limitations](#p-known-limitations)
- [Q. Security Notes](#q-security-notes)

---

## B. Core Features

1. **Multi-Tenant Architecture** — Every tenant owns isolated users, settings, workflows, executions, tasks, and audit logs enforced by JWT `tenant_id` scoping and PostgreSQL `ENABLE`/`FORCE ROW LEVEL SECURITY` policies.
2. **Workflow Management and Versioning** — Create, update, duplicate, soft-archive (`DELETE /api/v1/workflows/{workflow_id}`), and manage numbered workflow versions (`draft`, `published`, rollback to prior versions, and read-only version graph retrieval).
3. **Visual Workflow Builder** — React Flow (`@xyflow/react`) canvas in `frontend/` for authoring trigger, condition, webhook, and human task nodes and validating directed acyclic graphs (DAGs) before publishing.
4. **API-Based Workflow Triggers** — Trigger published workflows synchronously via authenticated JWT requests (`POST /api/v1/workflows/{workflow_id}/execute`) or externally via HMAC-SHA256-signed webhooks (`POST /api/v1/webhooks/{tenant_id}/{workflow_id}?mode=sync|async`) with replay timestamp validation, `Idempotency-Key` deduplication, and Redis sliding-window rate limiting.
5. **Condition Nodes** — Evaluate nested dot-path fields (such as `customer.email`) using `==`, `!=`, `>`, `>=`, `<`, `<=`, `contains`, `starts_with`, and `is_empty` combined with `AND`/`OR` logic to route `true` and `false` branches.
6. **Outbound Webhook Nodes** — Call external HTTPS endpoints (port 443 only) with `{{key}}` template rendering, DNS/IP SSRF validation blocking non-global addresses, disabled redirects, configurable retries (`0..3` with exponential backoff), and timeouts (`1..30`s).
7. **Human Task Nodes** — Pause execution in the `paused` state (node `waiting`), create an assigned tenant task record, and resume execution automatically along `completed`/`default` or `rejected` branches when the assignee or an admin responds.
8. **Durable Workflow Execution** — Async webhook triggers write `workflow_executions` (`queued`), `outbox_events` (`pending`), and `audit_logs` in a single database transaction. Celery Beat polls the outbox every 5 seconds using `FOR UPDATE SKIP LOCKED` lease recovery and dispatches Celery worker tasks with duplicate-delivery guards.
9. **AI-Assisted Workflow Generation** — Convert natural-language descriptions into validated draft DAGs via the Google Gemini SDK (`google-genai`), grounded strictly in the calling tenant's active users and task types. Generated graphs are saved as drafts and never auto-published.
10. **Execution History and Auditability** — Inspect tenant-wide and per-workflow executions, enriched node-level execution timelines (`node_name`, `node_type`, input/output payloads, errors, attempt numbers), and tenant audit logs covering workflow, settings, webhook secret rotation, and task actions.

---

## C. Technology Stack

| Layer | Technology | Version | Purpose |
| --- | --- | --- | --- |
| Frontend framework | React | `^19.0.0` | Component-driven SPA UI (`frontend/`) |
| Frontend language | TypeScript | `^5.7.2` | End-to-end static typing across UI and API client |
| Frontend build tool | Vite | `^6.0.0` | Local dev server (`5173`) and production bundling |
| Styling | Tailwind CSS (`@tailwindcss/vite`) | `^4.0.0` | Utility-first styling without runtime CSS overhead |
| Workflow canvas | `@xyflow/react` | `^12.3.6` | Interactive DAG node-and-edge builder |
| Server state & routing | `@tanstack/react-query`, `react-router-dom` | `^5.62.0`, `^7.1.0` | Cached API fetching and SPA navigation |
| Backend framework | FastAPI (Uvicorn) | `0.168.3` (`0.58.0`) | Typed REST API, OpenAPI/Swagger docs, dependency injection |
| Backend language | Python | `3.11+` | API server, execution engine, Celery tasks |
| Validation | Pydantic | `2.14.4` | Request/response schemas and node graph validation |
| Database | PostgreSQL | `17` | ACID relational store, JSON columns, native RLS, `SKIP LOCKED` |
| ORM | SQLAlchemy | `2.1.10` | Relational models, queries, and session lifecycle |
| Migrations | Alembic | `1.20.1` | Versioned schema, RLS policy, and SQL function migrations (13 scripts) |
| DB driver | psycopg | `3.3.10` | PostgreSQL driver (`postgresql+psycopg`) |
| Multi-tenant isolation | PostgreSQL RLS + `set_config` | Native | Hard DB-level enforcement via `app.current_tenant` |
| Background jobs | Celery | `5.7.0` | Durable worker execution and 5-second Beat outbox polling |
| Message broker & rate limit | Redis | `7-alpine` (`redis==8.2.1`) | Celery broker/result backend and Lua sliding-window rate limiter |
| Auth & hashing | PyJWT, `pwdlib` + `argon2-cffi` | `2.15.1`, `0.4.2`, `25.1.0` | HS256 JWT tokens (30 min expiry) and Argon2 password hashing |
| Outbound HTTP | `httpx` | `0.29.0` | Safe outbound webhook execution (`follow_redirects=False`, `trust_env=False`) |
| AI integration | `google-genai` | `3.12.0` | Structured JSON workflow draft generation (default `gemini-2.5-flash`) |

---

## D. System Architecture

MINT separates synchronous API handling from durable background processing while pushing tenant enforcement all the way into PostgreSQL:

- **Frontend (`frontend/`)**: Single-page React application communicating with FastAPI over REST (`/api/v1/*`) using bearer JWT tokens.
- **Backend API (`backend/app/main.py`)**: FastAPI app mounting routers for auth, users, workflows, graph editing, versions, executions, tasks, tenant settings, audit logs, public webhooks, and AI generation, plus `GET /health` and Swagger docs (`/docs`).
- **Database (PostgreSQL 17)**: Stores all 12 tables. Runtime connections connect via `APP_DATABASE_URL` (`app_user` role) subject to `FORCE ROW LEVEL SECURITY`. Alembic migrations run under `DATABASE_URL`.
- **Execution Engine (`backend/app/services/execution_service.py`)**: Traverses validated DAG nodes (`trigger`, `condition`, `webhook`, `task`), records `node_executions`, manages `execution_context`, pauses on human tasks, and resumes on task completion/rejection.
- **Durable Background Processing (`outbox_events` + Celery + Redis)**: Async webhook requests commit `workflow_executions` and `outbox_events` atomically. Celery Beat runs `dispatch_outbox_events` every 5 seconds, leasing pending/expired rows via `public.claim_outbox_events` (`FOR UPDATE SKIP LOCKED`) and enqueuing `execute_workflow_task` on Redis.
- **AI Integration (`backend/app/services/ai_workflow_service.py`)**: Calls the Gemini API with tenant-scoped active users and existing task types, then validates the returned JSON with the exact same Pydantic schemas and `validate_workflow_graph()` used by manual edits before saving a draft.

```mermaid
flowchart LR
    User([User / External Caller])
    FE[React Frontend<br/>frontend/]
    API[FastAPI API<br/>backend/app/main.py<br/>JWT + Tenant Context]
    RL[(Redis 7<br/>Rate Limit + Broker)]
    DB[(PostgreSQL 17<br/>RLS Enforced via app_user)]
    Outbox[Transactional Outbox<br/>outbox_events + SECURITY DEFINER fns]
    Beat[Celery Beat<br/>5s dispatch poll]
    Worker[Celery Worker<br/>execute_workflow_task]
    Ext([External HTTPS<br/>Webhook Target])
    Gemini([Google Gemini API<br/>google-genai])

    User -->|HTTPS / UI| FE
    FE -->|REST + Bearer JWT| API
    User -->|Signed Webhook + Idempotency-Key| API
    API -->|Lua sliding-window check| RL
    API -->|SET LOCAL app.current_tenant<br/>RLS-scoped SQL| DB
    API -->|mode=async atomic tx| Outbox
    Outbox -.->|stored in| DB
    Beat -->|claim_outbox_events<br/>SKIP LOCKED| Outbox
    Beat -->|enqueue task| RL
    RL -->|deliver task| Worker
    Worker -->|SET LOCAL app.current_tenant<br/>FOR UPDATE lock| DB
    Worker -->|SSRF-checked HTTPS| Ext
    API -->|mode=sync HTTPS| Ext
    API -->|tenant-scoped prompt<br/>draft generation only| Gemini
```

---

## E. Workflow Execution Lifecycle

1. **Author & validate**: A user builds or AI-generates a workflow graph (`PUT /api/v1/workflows/{workflow_id}/graph` or `POST .../ai-generate`). Graph validation ensures exactly one `trigger`, unique `node_key` values, reachability from trigger, no cycles, and valid edge references.
2. **Publish version**: Calling `POST /api/v1/workflows/{workflow_id}/versions/{version_id}/publish` promotes an immutable version and marks the workflow `published`. Only published workflows can execute.
3. **Trigger arrives**:
   - **Authenticated sync**: `POST /api/v1/workflows/{workflow_id}/execute` (optional `Idempotency-Key`).
   - **External webhook**: `POST /api/v1/webhooks/{tenant_id}/{workflow_id}?mode=sync|async` (max 1 MB body, HMAC-SHA256 signature, ±300s timestamp window, idempotency check before consuming Redis rate-limit quota).
4. **Sync path (`mode=sync` or `/execute`)**: `start_execution()` inserts `workflow_executions` with `status="running"` and immediately invokes `run_workflow()` inside the HTTP request.
5. **Async path (`mode=async`)**: FastAPI atomically commits `workflow_executions` (`status="queued"`), `outbox_events` (`status="pending"`), and an `audit_logs` record, returning HTTP `202 Accepted`.
6. **Outbox dispatch**: Every 5 seconds, Celery Beat calls `public.claim_outbox_events(batch_size=20)`. It expires stuck `dispatching` leases past 120s (marking rows with `attempts >= 10` as `'dead'`), claims rows via `FOR UPDATE SKIP LOCKED`, enqueues `execute_workflow_task`, and marks them dispatched (or releases with exponential backoff `min(5 * 2**(attempts-1), 900)`s).
7. **Worker pickup**: The Celery worker (`acks_late=True`, `worker_prefetch_multiplier=1`, `max_retries=8`) sets tenant context, locks the `workflow_executions` row with `FOR UPDATE`, skips duplicate delivery if `status != "queued"`, transitions `queued` → `running`, and calls `run_workflow()`. Exhausted retries mark a still-`queued` execution `failed`.
8. **Node traversal**: Nodes execute sequentially along matching `branch_key` edges (`default`, `true`/`false`, `success`, etc.), recording each `node_executions` row and updating `execution_context`.
9. **Pause on human task**: When hitting a `task` node, the engine creates a `tasks` row, sets the node execution to `waiting`, and transitions the execution to `paused`.
10. **Resume & finalize**: Completing or rejecting the task stores the response under `execution_context["task"]`, marks the waiting node execution `completed`, and routes along `completed` (falling back to `default`) or `rejected`. If no outgoing edge exists, `rejected` finishes the execution as `failed` (`"Human task was rejected"`) and `completed` finishes as `completed`.

```mermaid
stateDiagram-v2
    [*] --> queued: Async webhook (202)<br/>+ outbox_events row
    [*] --> running: Sync trigger / execute (200)
    queued --> running: Celery worker claims<br/>(FOR UPDATE lock)
    queued --> failed: Max Celery retries (8)<br/>exhausted
    running --> paused: Reaches task node<br/>(node_execution = waiting)
    paused --> running: Task completed or rejected<br/>(resumes next branch)
    running --> completed: All nodes finished<br/>(or task completed w/ no edge)
    running --> failed: Node/webhook error or<br/>task rejected w/ no edge
    paused --> failed: Task rejected w/ no outgoing edge
    completed --> [*]
    failed --> [*]
```

---

## F. Multi-Tenant Architecture and Security

Tenant isolation is enforced in layers so that a bug in an API handler cannot leak another tenant's rows:

- **Tenants & Users**: Users belong to exactly one tenant (`users.tenant_id`, unique `(tenant_id, email)`). Login (`POST /api/v1/auth/login`) requires `tenant_id`, `email`, and `password`, setting tenant context before verifying the Argon2 password hash.
- **JWT propagation**: Access tokens are HS256-signed with `JWT_SECRET` (30-minute expiry) and carry the user and `tenant_id` claims. Authenticated dependencies verify the token and call `set_tenant_context(db, tenant_id)` before querying.
- **PostgreSQL Row-Level Security (RLS)**: Runtime connections use `APP_DATABASE_URL` (`app_user`). Every tenant-owned table enforces both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` using `SELECT set_config('app.current_tenant', :tenant_id, true)`. If `app.current_tenant` is unset, `NULLIF(..., '')::uuid` evaluates to `NULL` and zero rows match.
- **Cross-tenant prevention**: Child tables without a direct `tenant_id` column (`workflow_versions`, `workflow_nodes`, `workflow_edges`, `node_executions`) enforce isolation via `EXISTS` joins back to `workflows` or `workflow_executions`. AI generation additionally rejects any generated `assigned_to` UUID or `task_type` outside the active tenant.
- **Webhook security & rate limiting**:
  - Per-tenant `webhook_signing_secret` stored in `tenant_settings` and rotatable by tenant admins via `POST /api/v1/tenant/settings/rotate-webhook-secret`.
  - Incoming `POST /api/v1/webhooks/{tenant_id}/{workflow_id}` checks payload size (≤ 1 MB), `X-MINT-Timestamp` (±300s), and HMAC-SHA256 `X-MINT-Signature` over `f"{timestamp}.{raw_body}"` (optional `sha256=` prefix).
  - Redis Lua sliding-window rate limiter (`mint:rate_limit:{tenant_id}`, 60-second window, ceiling `tenant_settings.rate_limit_ceiling`) **fails closed** with HTTP `503` if Redis is unavailable.
  - Idempotent replays are checked before consuming rate-limit tokens and return HTTP `200` with `idempotent_replay: true`.

Excerpt from `backend/migrations/versions/a237c6e3eb9c_implement_tenant_row_level_security.py`:

```sql
ALTER TABLE public."workflows" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."workflows" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation
ON public."workflows"
FOR ALL
TO app_user
USING (
    tenant_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
)
WITH CHECK (
    tenant_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
);

-- Child tables without a direct tenant_id enforce isolation via EXISTS:
CREATE POLICY tenant_isolation
ON public."workflow_nodes"
FOR ALL
TO app_user
USING (
    EXISTS (
        SELECT 1
        FROM public.workflow_versions v
        JOIN public.workflows w ON w.id = v.workflow_id
        WHERE v.id = workflow_nodes.workflow_version_id
          AND w.tenant_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM public.workflow_versions v
        JOIN public.workflows w ON w.id = v.workflow_id
        WHERE v.id = workflow_nodes.workflow_version_id
          AND w.tenant_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
    )
);
```

*(Note: `outbox_events` was added in a later migration `1de62710d2db` and is accessed by workers through `SECURITY DEFINER` PostgreSQL functions: `claim_outbox_events`, `mark_outbox_dispatched`, and `release_outbox_event`.)*

---

## G. Workflow Node Types

| Node | Purpose | Configuration | Output / Behaviour |
| --- | --- | --- | --- |
| `trigger` | Entry point for a workflow (exactly one required per graph). | `{"event": "api"}` | Passes incoming trigger payload into `execution_context` and follows outgoing `default` edge. |
| `condition` | Evaluates one or more rules against payload/context data and branches execution. | `{"conditions": [{"field": "amount", "operator": ">", "value": 1000}], "logic": "AND"}` (also `OR`) | Supports dot-paths (e.g., `customer.email`) and operators `==`, `!=`, `>`, `>=`, `<`, `<=`, `contains`, `starts_with`, `is_empty`. Routes `true` or `false` branch. |
| `webhook` | Calls an external HTTPS system with templated JSON data. | `method` (`GET`/`POST`/`PUT`/`PATCH`/`DELETE`), `url`, `headers`, `body`, `timeout_seconds` (`1..30`, default `10`), `retries` (`0..3`) | Renders `{{key}}` placeholders, enforces HTTPS port 443, rejects private/non-global DNS IPs and credentials, disables redirects (`follow_redirects=False`) and env proxies (`trust_env=False`), retries with `min(2**attempt, 4)`s backoff. |
| `task` | Pauses execution for human review, approval, or form input. | `task_type`, `title`, `description`, `assigned_to` (tenant user UUID), `form_data` | Sets `node_executions.status="waiting"` and `workflow_executions.status="paused"`. Resumes on `complete` (`completed`/`default` edge) or `reject` (`rejected` edge; fails execution if no edge). Stores response in `execution_context["task"]`. |

---

## H. AI-Assisted Workflow Generation

Endpoint: `POST /api/v1/workflows/{workflow_id}/ai-generate`

1. Rejects requests for archived workflows (`409`) or missing `GEMINI_API_KEY` (`503`).
2. Loads **tenant-scoped context only**: active users in the calling tenant and allowed `task_type` values merged from `tasks.task_type` and existing tenant `workflow_nodes.config["task_type"]`.
3. Builds a structured prompt containing node schemas, operator rules, DAG constraints, and the tenant's allowed users/task types.
4. Calls Gemini (`GEMINI_MODEL`, default `gemini-2.5-flash`) via `google-genai` with `response_mime_type="application/json"` and `temperature=0.2`.
5. Parses the JSON response; if `clarification_needed` is `true`, returns the `clarification_question` to the user without modifying the workflow.
6. Validates every generated node and edge with Pydantic (`NodeCreate`, `EdgeCreate`).
7. Runs `validate_tenant_task_references()` to block any `task_type` or `assigned_to` UUID outside the tenant, then runs the exact same `validate_workflow_graph()` DAG validator used by manual editing.
8. Saves the validated graph into an editable **draft** version (`save_workflow_graph`). AI-generated drafts are **never** auto-published—a user must review and explicitly publish them.

Required environment variables: `GEMINI_API_KEY` (required to enable AI generation), `GEMINI_MODEL` (optional, defaults to `gemini-2.5-flash`).

---

## I. Repository Structure

```text
mint-workflow-engine/
├── .env.example                 # Root template of environment variable names (no secrets)
├── docker-compose.yml           # Local PostgreSQL 17 (5433:5432) and Redis 7-alpine (6379:6379)
├── backend/                     # Authoritative Python backend
│   ├── alembic.ini              # Alembic configuration
│   ├── pytest.ini               # pytest configuration (testpaths=tests)
│   ├── requirements.txt         # Pinned Python dependencies (UTF-16 encoded)
│   ├── app/
│   │   ├── main.py              # FastAPI entrypoint, routers, GET /health
│   │   ├── api/v1/              # auth, users, workflows, graph, versions, executions,
│   │   │                        # tasks, tenant_settings, audit_logs, public_webhooks, ai_workflows
│   │   ├── core/                # celery_app, dependencies, security, tenant, webhook_rate_limit
│   │   ├── db/                  # database.py (APP_DATABASE_URL, set_tenant_context), base.py
│   │   ├── models/              # 12 SQLAlchemy models
│   │   ├── schemas/             # Pydantic request/response schemas
│   │   ├── services/            # execution, graph, validator, version, webhook, task, audit, ai
│   │   └── tasks/               # outbox_tasks.py (Beat dispatcher), workflow_tasks.py (worker)
│   ├── migrations/              # env.py + 13 Alembic revisions (tables, RLS, outbox functions)
│   ├── scripts/seed.py          # Idempotent demo seed script (2 tenants, 4 users, 4 workflows)
│   └── tests/                   # 9 pytest test modules
├── frontend/                    # React 19 + TypeScript + Vite SPA
│   ├── .env.example             # VITE_API_BASE_URL template
│   ├── API_CONTRACT.md          # Frontend-to-backend API contract notes
│   ├── README.md                # Frontend-specific quickstart & architecture notes
│   ├── package.json             # Frontend scripts and dependencies
│   └── src/
│       ├── api/                 # HTTP client and typed endpoint wrappers
│       ├── components/          # Shared UI primitives
│       ├── features/            # Domain modules (builder, executions, tasks, AI, settings)
│       ├── hooks/               # Reusable React hooks
│       ├── layouts/             # Authenticated shell & navigation
│       ├── pages/               # Route views
│       ├── types/               # Shared TypeScript interfaces
│       └── utils/               # Formatters and helpers
├── server.ts                    # Non-authoritative Express preview mirror (AI Studio sandbox only)
└── src/                         # Supporting in-memory store/AI mirror for server.ts only
```

---

## J. Database Overview

All 12 SQLAlchemy tables reside in PostgreSQL `public`:

| Table | Purpose | Tenant Ownership | Key Relationships |
| --- | --- | --- | --- |
| `tenants` | Organization/workspace root (`timezone` defaults to `UTC`). | Root (`id = app.current_tenant`) | Parent of users, settings, workflows, executions, tasks, audit logs, outbox |
| `users` | Tenant accounts with Argon2 `password_hash` and `role` (`admin`/`member`). | Direct `tenant_id` (RLS) | FK → `tenants`; unique `(tenant_id, email)` |
| `tenant_settings` | Per-tenant `webhook_signing_secret` and `rate_limit_ceiling` (default `100`). | Direct `tenant_id` PK (RLS) | 1:1 FK → `tenants` |
| `workflows` | Workflow metadata, `status`, `trigger_type`, `webhook_slug`. | Direct `tenant_id` (RLS) | FK → `tenants`, `users` (`created_by`); unique `(tenant_id, webhook_slug)` |
| `workflow_versions` | Numbered immutable/draft snapshots with `graph` JSON. | Via `workflows` `EXISTS` (RLS) | FK → `workflows`; unique `(workflow_id, version_number)` |
| `workflow_nodes` | Relational DAG nodes (`node_key`, `node_type`, `config`, canvas x/y). | Via `workflow_versions → workflows` (RLS) | FK → `workflow_versions` |
| `workflow_edges` | Directed edges between nodes with `branch_key` (default `default`). | Via `workflow_versions → workflows` (RLS) | FK → `workflow_versions`, `workflow_nodes` (source & target) |
| `workflow_executions` | Execution runs (`queued`/`running`/`paused`/`completed`/`failed`), payloads, `idempotency_key`. | Direct `tenant_id` (RLS) | FK → `tenants`, `workflows`, `workflow_versions` |
| `node_executions` | Per-node execution trace, status, I/O JSON, errors, attempt count. | Via `workflow_executions` `EXISTS` (RLS) | FK → `workflow_executions`, `workflow_nodes` |
| `tasks` | Human-in-the-loop review items (`pending`/`completed`/`rejected`). | Direct `tenant_id` (RLS) | FK → `tenants`, `workflow_executions`, `node_executions`, `users` (`assigned_to`) |
| `audit_logs` | Immutable action trail (`action`, `resource_type`, `resource_id`, `details`). | Direct `tenant_id` (RLS) | FK → `tenants`, `users` (`SET NULL`) |
| `outbox_events` | Transactional queue for async execution dispatch (`pending`/`dispatching`/`dispatched`/`dead`). | Direct `tenant_id` (`SECURITY DEFINER` fns) | FK → `tenants`, `workflow_executions` (unique) |

```mermaid
erDiagram
    tenants ||--o{ users : has
    tenants ||--|| tenant_settings : configures
    tenants ||--o{ workflows : owns
    tenants ||--o{ workflow_executions : owns
    tenants ||--o{ tasks : owns
    tenants ||--o{ audit_logs : logs
    tenants ||--o{ outbox_events : emits
    users ||--o{ workflows : creates
    users ||--o{ tasks : assigned_to
    workflows ||--o{ workflow_versions : versions
    workflow_versions ||--o{ workflow_nodes : contains
    workflow_versions ||--o{ workflow_edges : connects
    workflow_nodes ||--o{ workflow_edges : source_target
    workflow_versions ||--o{ workflow_executions : executed_by
    workflow_executions ||--o{ node_executions : traces
    workflow_nodes ||--o{ node_executions : runs
    workflow_executions ||--|| outbox_events : queued_via
    node_executions ||--o{ tasks : pauses_for
```

---

## K. API Overview

Interactive OpenAPI documentation is served by FastAPI at `http://localhost:8000/docs` (ReDoc at `/redoc`, raw schema at `/openapi.json`). Health check: `GET /health`. All API routes below are prefixed with `/api/v1`.

| Category | Method & Path | Notes |
| --- | --- | --- |
| **Auth** | `POST /auth/login` | Body: `{ tenant_id, email, password }` → returns JWT `access_token` |
| | `GET /auth/me` | Returns authenticated user profile |
| **Users** | `GET /users` | Safe tenant-scoped user list (`active_only`, `skip`, `limit`) |
| **Workflows** | `POST /workflows`, `GET /workflows` | Create and list tenant workflows |
| | `GET /workflows/{workflow_id}`, `PATCH /workflows/{workflow_id}` | Fetch and update workflow metadata |
| | `PATCH /workflows/{workflow_id}/archive`, `DELETE /workflows/{workflow_id}` | Soft-archive (preserves executions & audit logs) |
| | `POST /workflows/{workflow_id}/duplicate` | Duplicate workflow |
| **Versioning & Graph** | `PUT /workflows/{workflow_id}/graph` | Validate and save graph to draft version |
| | `POST /workflows/{workflow_id}/versions/draft` | Create a new editable draft version |
| | `GET /workflows/{workflow_id}/versions` | List version history |
| | `GET /workflows/{workflow_id}/versions/{version_id}/graph` | Read-only graph for any specific version |
| | `POST /workflows/{workflow_id}/versions/{version_id}/publish` | Publish version |
| | `POST /workflows/{workflow_id}/versions/{version_id}/rollback` | Roll back active version |
| **Triggering** | `POST /webhooks/{tenant_id}/{workflow_id}?mode=sync\|async` | Public HMAC-signed trigger (`X-MINT-Timestamp`, `X-MINT-Signature`, `Idempotency-Key`) |
| **Executions** | `POST /workflows/{workflow_id}/execute` | Authenticated sync run (optional `Idempotency-Key`) |
| | `GET /executions` | Paginated tenant-wide execution list (`status`, `workflow_id`, `skip`, `limit`) |
| | `GET /workflows/{workflow_id}/executions` | Per-workflow execution history |
| | `GET /workflows/{workflow_id}/executions/{execution_id}` | Detailed execution + enriched `node_executions` |
| | `GET /workflows/{workflow_id}/executions/{execution_id}/nodes` | Node-level execution history with `node_name`, `node_type` |
| **Tasks** | `GET /tasks/my` | Tasks assigned to the authenticated user |
| | `GET /tasks/{task_id}` | Retrieve task (assignee or admin) |
| | `POST /tasks/{task_id}/complete`, `POST /tasks/{task_id}/reject` | Decide task and resume workflow execution |
| | `POST /tasks/{task_id}/reassign` | Reassign task to another active tenant user |
| **Tenant & Audit** | `GET /tenant` | Current tenant info (`name`, `slug`, `timezone`) |
| | `GET /tenant/settings`, `PATCH /tenant/settings` | Read/update `rate_limit_ceiling` and `timezone` (admin-only PATCH) |
| | `POST /tenant/settings/rotate-webhook-secret` | Rotate HMAC signing secret (admin-only) |
| | `GET /audit-logs` | Paginated tenant audit logs (`action`, `resource_type`, `skip`, `limit`) |
| **AI Generation** | `POST /workflows/{workflow_id}/ai-generate` | Generate a draft workflow graph via Gemini |

For frontend client usage and payload details, see [`frontend/API_CONTRACT.md`](frontend/API_CONTRACT.md) and [`frontend/README.md`](frontend/README.md).

---

## L. Installation and Local Setup

### Prerequisites

- **Docker** & **Docker Compose** (for PostgreSQL 17 and Redis 7)
- **Python 3.11+**
- **Node.js 18+** & **npm**

### 1. Clone the repository

```bash
git clone https://github.com/ishrathjahaan0786/mint-workflow-engine.git
cd mint-workflow-engine
```

### 2. Configure environment and start PostgreSQL + Redis

Create a root `.env` (for `docker compose`) and `backend/.env` with your local credentials (never commit `.env` files):

```bash
cp .env.example .env
cp .env.example backend/.env
```

Set at minimum `POSTGRES_ADMIN_USER`, `POSTGRES_ADMIN_PASSWORD`, `POSTGRES_DB`, `DB_HOST=localhost`, `DB_PORT=5433`, `DATABASE_URL` (admin connection for Alembic), `APP_DATABASE_URL` (restricted `app_user` connection for RLS runtime), `JWT_SECRET` (random value that does **not** start with `change_me`), and `REDIS_URL=redis://localhost:6379/0`.

Start the infrastructure services:

```bash
docker compose up -d
docker compose ps
```

Verify both containers report healthy:
- PostgreSQL 17 listens on `localhost:5433` (`pg_isready`).
- Redis 7 listens on `localhost:6379` (`redis-cli ping`).

### 3. Install backend dependencies and run migrations

```bash
cd backend
python -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
alembic upgrade head
```

> `backend/requirements.txt` is UTF-16 encoded. Modern `pip` (23+) reads it automatically; if an older parser errors, convert it locally without modifying the tracked file.

Ensure the PostgreSQL `app_user` role referenced by `APP_DATABASE_URL` exists with the appropriate table/function grants required by your migrations before starting FastAPI/Celery.

### 4. Seed demo data

Set `MINT_DEMO_WEBHOOK_URL` to a real, public HTTPS endpoint (port 443, no credentials or private IP) that passes `validate_webhook_url()`:

```bash
export MINT_DEMO_WEBHOOK_URL="https://httpbin.org/post"
python -m scripts.seed
```

This idempotently creates 2 tenants (`tenant-alpha`, `tenant-beta`), 4 users, tenant settings with random webhook secrets, and 4 published demo workflows.

### 5. Start FastAPI, Celery worker, and Celery Beat

Open separate terminals inside `backend/` with the virtual environment activated:

```bash
# Terminal 1 — FastAPI API (port 8000)
uvicorn app.main:app --reload --port 8000

# Terminal 2 — Celery Worker (required for mode=async webhook execution)
celery -A app.core.celery_app worker --loglevel=info

# Terminal 3 — Celery Beat (required to poll outbox_events every 5 seconds)
celery -A app.core.celery_app beat --loglevel=info
```

Verify the API is running: `curl http://localhost:8000/health`

### 6. Install and start the frontend

In a new terminal from the repository root:

```bash
cd frontend
cp .env.example .env
# Set VITE_API_BASE_URL=http://localhost:8000 to target FastAPI directly
# (or leave blank when routing /api through a same-origin reverse proxy)
npm install
npm run dev
```

Frontend runs on `http://localhost:5173`. See [Known Limitations](#p-known-limitations) regarding CORS when calling `http://localhost:8000` directly from a browser.

---

## M. Environment Variables

Only variables referenced in the actual source code are listed below. Never commit real credentials or keys.

| Variable | Component | Purpose | Required |
| --- | --- | --- | --- |
| `POSTGRES_ADMIN_USER` | Docker / `seed.py` | PostgreSQL admin username | Yes (Docker & seed) |
| `POSTGRES_ADMIN_PASSWORD` | Docker / `seed.py` | PostgreSQL admin password | Yes (Docker & seed) |
| `POSTGRES_DB` | Docker / `seed.py` | PostgreSQL database name | Yes (Docker & seed) |
| `DB_HOST` | `seed.py` | PostgreSQL host (e.g., `localhost`) | Yes (seed) |
| `DB_PORT` | `seed.py` | PostgreSQL host port (default `5433`) | No |
| `DATABASE_URL` | Alembic (`migrations/env.py`) | SQLAlchemy URL used to run migrations | Yes (migrations) |
| `APP_DATABASE_URL` | Backend (`app/db/database.py`) | Runtime SQLAlchemy URL using `app_user` (RLS-enforced) | Yes |
| `JWT_SECRET` | Backend (`app/core/security.py`) | HS256 JWT signing secret (raises error if missing or starts with `change_me`) | Yes |
| `REDIS_URL` | Backend / Celery | Redis URL for Celery broker and webhook rate limiter (default `redis://localhost:6379/0`) | Yes (rate limit & async) |
| `CELERY_RESULT_BACKEND` | Celery (`app/core/celery_app.py`) | Optional Celery result backend (default `redis://localhost:6379/1`) | No |
| `GEMINI_API_KEY` | Backend (`ai_workflow_service.py`) | Google Gemini API key (returns HTTP `503` if missing) | No (AI only) |
| `GEMINI_MODEL` | Backend (`ai_workflow_service.py`) | Gemini model name (default `gemini-2.5-flash`) | No |
| `MINT_DEMO_WEBHOOK_URL` | `backend/scripts/seed.py` | Public HTTPS URL placed into seeded outbound webhook nodes | Yes (seed only) |
| `VITE_API_BASE_URL` | Frontend (`frontend/.env`) | Base URL of FastAPI backend (e.g., `http://localhost:8000`; empty for same-origin proxy) | Yes (unless proxied) |

*(Note: Root `.env.example` also lists `APP_DB_USER`, `APP_DB_PASSWORD`, `PLATFORM_ADMIN_KEY`, and `PORT`; `PORT` is used by the optional AI Studio Express preview mirror, while `APP_DB_USER`, `APP_DB_PASSWORD`, and `PLATFORM_ADMIN_KEY` are not read directly by `backend/app/` code.)*

---

## N. Testing

Automated backend tests use `pytest` (`backend/pytest.ini`: `testpaths = tests`, `pythonpath = .`, `addopts = -v`).

```bash
cd backend
pytest
```

Test suites in `backend/tests/`:

| Test File | Coverage Area |
| --- | --- |
| `test_health.py` | FastAPI `/health` endpoint |
| `test_auth_dependencies.py` | JWT verification and auth dependency behavior |
| `test_tenant_isolation.py` | Multi-tenant isolation and RLS boundary checks |
| `test_graph_validator.py` | DAG validation (single trigger, reachability, cycles, edge keys) |
| `test_condition_evaluation.py` | Condition operators, dot-paths, `AND`/`OR` logic |
| `test_execution_routing.py` | Branch traversal, task pause/resume routing |
| `test_webhook_service.py` | HTTPS/SSRF validation, template rendering, retries |
| `test_background_tasks.py` | Outbox dispatch and Celery worker task handling |
| `test_remediation.py` | Remediation endpoints, seed resolvers, AI task-type context |

Frontend static checks:

```bash
cd frontend
npm run lint    # tsc --noEmit
npm run build   # Vite production bundle
```

> **Verification status**: In the Node-only environment where this README was produced, `pip`, `pytest`, PostgreSQL, Redis, and Docker were not installed, so the Python `pytest` suite could **not** be executed directly here. Run `cd backend && pytest` against a configured PostgreSQL 17 + Redis 7 environment to verify end-to-end backend tests.

---

## O. Demonstration Workflow

1. **Seed the database** following [Step 4 above](#4-seed-demo-data). Note the generated `tenant_id` UUIDs for `tenant-alpha` and `tenant-beta` from PostgreSQL (`SELECT id, slug FROM tenants;`)—`POST /api/v1/auth/login` requires `tenant_id`.
2. **Demo accounts created by `seed.py`**:
   - Tenant Alpha (`tenant-alpha`): `admin@alpha.local` / `AlphaDemo@123` (admin), `member@alpha.local` / `AlphaDemo@123` (member)
   - Tenant Beta (`tenant-beta`): `admin@beta.local` / `BetaDemo@123` (admin), `member@beta.local` / `BetaDemo@123` (member)
3. **Sign in** as `admin@alpha.local` with Tenant Alpha's `tenant_id`.
4. **Inspect seeded workflows**: Open `Tenant Alpha Demo Workflow 1` or `Tenant Alpha Demo Workflow 2` (both published with `API Trigger` → `Check Request Amount` → `Notify External System` / `Human Approval`).
5. **Open the visual builder** to inspect the DAG nodes, edges, condition rule (`amount > 1000`), webhook URL, and task assignee.
6. **Create & publish a change**: Save a draft edit, confirm the version number increments, and publish it (or inspect previous versions read-only).
7. **Trigger an execution** with payload `{"amount": 2500}` using the execute endpoint or signed webhook (`mode=sync` or `mode=async` with Celery worker + Beat running).
8. **Observe condition branching & outbound webhook**: Because `amount > 1000`, `Notify External System` executes and forwards the templated JSON to `MINT_DEMO_WEBHOOK_URL`.
9. **Verify human task pause**: Execution pauses at `Human Approval` (`status = paused`, node `waiting`).
10. **Open Tasks** (`GET /api/v1/tasks/my`), review the pending approval task, and click **Complete** (or **Reject**).
11. **Inspect execution timeline**: Refresh the execution details to confirm the workflow transitioned from `paused` → `completed` (or `failed` if rejected with no outgoing edge) with full node names, types, inputs, and outputs.
12. **Verify tenant isolation**: Sign in as `admin@beta.local` with Tenant Beta's `tenant_id` and confirm none of Tenant Alpha's workflows, executions, tasks, or audit logs are visible.
13. **Optional — AI Studio**: Configure `GEMINI_API_KEY`, create a draft workflow, and generate a DAG from natural language. Review the generated draft in the builder before manually publishing.

---

## P. Known Limitations

- **Configuration requirements**
  - `JWT_SECRET` must be set and must not begin with `change_me`, or the backend refuses to start.
  - `MINT_DEMO_WEBHOOK_URL` is required to run `backend/scripts/seed.py` and must be a public HTTPS URL (port 443, no private IPs or credentials).
  - `GEMINI_API_KEY` is optional; without it, `POST /api/v1/workflows/{workflow_id}/ai-generate` returns HTTP `503`.
- **Backend limitations**
  - `backend/app/main.py` does not register FastAPI `CORSMiddleware`. Running the Vite frontend on `http://localhost:5173` directly against `http://localhost:8000` in a browser requires either a same-origin reverse proxy / Vite proxy or adding CORS at the gateway/app layer.
  - `webhook_service.py` reads `config.get("timeout_seconds", 10)` (capped `1..30`s), while `seed.py` writes `"timeout": 15`; seeded webhook nodes therefore execute with the 10-second default unless `timeout_seconds` is explicitly configured.
  - `GET /api/v1/tasks/my` intentionally returns only the authenticated user's assigned tasks; there is no tenant-wide admin task list endpoint.
  - `DELETE /api/v1/workflows/{workflow_id}` soft-archives workflows instead of hard-deleting them so execution history and audit logs remain intact.
  - Redis rate limiting fails closed (HTTP `503`) when Redis is unreachable.
  - `backend/requirements.txt` is UTF-16 encoded.
- **Frontend limitations**
  - Full backend features (real RLS isolation, HMAC verification, Celery async dispatch, Redis rate limiting) only work when pointing `VITE_API_BASE_URL` at the FastAPI backend—not the preview mirror.
- **Demo-environment limitations**
  - The root-level `server.ts` and `src/` files exist solely as an in-memory Node/Express preview mirror for sandboxed previews; they do not provide PostgreSQL RLS, Celery Beat/Workers, Redis rate limiting, or durable outbox semantics.

---

## Q. Security Notes

- **Protect `.env` files**: Keep `JWT_SECRET`, `APP_DATABASE_URL`, `DATABASE_URL`, `POSTGRES_ADMIN_PASSWORD`, `REDIS_URL`, and `GEMINI_API_KEY` out of version control and browser bundles. Only `VITE_*` variables belong in `frontend/.env`.
- **Generate strong secrets**: Use a cryptographically random `JWT_SECRET` and rotate tenant webhook secrets via `POST /api/v1/tenant/settings/rotate-webhook-secret` if exposed.
- **Demo credentials**: Seeded accounts (`AlphaDemo@123`, `BetaDemo@123`) are strictly for local demonstrations—do not deploy seeded accounts or demo data to production or store sensitive customer information in demo workflows.
- **Use the real backend for security evaluation**: Always evaluate JWT auth, PostgreSQL RLS, HMAC signature verification, SSRF protections, and rate limiting against `backend/` with PostgreSQL 17 and Redis 7 running.
- **Safe outbound webhooks**: Never configure outbound webhook nodes to target internal services; the backend enforces HTTPS port 443 and blocks non-global IP addresses, redirects, and environment proxies.
