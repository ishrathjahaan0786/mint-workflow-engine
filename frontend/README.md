# MINT Frontend

React + TypeScript + Vite + Tailwind CSS frontend for the MINT multi-tenant workflow automation platform.

## Setup

```bash
cd frontend
npm install
cp .env.example .env
```

Set `VITE_API_BASE_URL` in `frontend/.env` to point at your running MINT backend (for example `http://localhost:8000`). Leave it empty when served behind the same origin as the API.

## Scripts

- `npm run dev` — start the Vite development server
- `npm run build` — build production assets to `frontend/dist`
- `npm run preview` — preview the production build locally

## Demo Seed Credentials

When running against a database seeded with `backend/scripts/seed.py` (or the included in-memory preview server), these demo accounts exist:

- **Tenant Alpha**: `admin@alpha.local` / `member@alpha.local` — password `AlphaDemo@123`
- **Tenant Beta**: `admin@beta.local` / `member@beta.local` — password `BetaDemo@123`

## Architecture Notes

- See `API_CONTRACT.md` for the exact backend endpoint contract, newly added remediation endpoints, and remaining limitations.
- The authoritative backend is the FastAPI + PostgreSQL (RLS) + Celery + Redis service under `backend/`. The root-level Express server (`server.ts`) is an in-memory preview mirror used solely to run the UI inside the AI Studio Node preview and does **not** verify PostgreSQL persistence or RLS behavior.
- Before running `backend/scripts/seed.py`, set `MINT_DEMO_WEBHOOK_URL` to a valid public HTTPS webhook URL. Seeded task nodes are assigned to an active user in the same tenant so paused tasks appear in `GET /api/v1/tasks/my`.
- Generated AI workflows are always saved as drafts and require explicit human publishing. When `GEMINI_API_KEY` is missing, the backend returns HTTP `503` and AI Studio displays a clean service-unavailable state with retry.
