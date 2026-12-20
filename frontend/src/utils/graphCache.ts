import type { WorkflowGraph } from "../types/api";

/**
 * The read-only FastAPI backend returns the full `graph` JSON in
 * `PUT /workflows/:id/graph` and `POST /workflows/:id/ai-generate`,
 * but `GET /workflows/:id/versions` omits `graph`.
 * This cache remembers backend-returned graphs scoped strictly by
 * `(tenantId, workflowId, versionId)` so reloads preserve saved drafts.
 */
function buildKey(tenantId: string, workflowId: string, versionId?: string): string {
  return versionId
    ? `mint_graph:${tenantId}:${workflowId}:${versionId}`
    : `mint_graph_latest:${tenantId}:${workflowId}`;
}

export function saveCachedGraph(
  tenantId: string,
  workflowId: string,
  versionId: string,
  graph: WorkflowGraph
): void {
  try {
    const serialized = JSON.stringify(graph);
    localStorage.setItem(buildKey(tenantId, workflowId, versionId), serialized);
    localStorage.setItem(buildKey(tenantId, workflowId), serialized);
  } catch {
    // Ignore storage quota errors
  }
}

export function loadCachedGraph(
  tenantId: string,
  workflowId: string,
  versionId?: string
): WorkflowGraph | null {
  try {
    const specific = versionId
      ? localStorage.getItem(buildKey(tenantId, workflowId, versionId))
      : null;
    const raw = specific ?? localStorage.getItem(buildKey(tenantId, workflowId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WorkflowGraph;
    if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) return null;
    return parsed;
  } catch {
    return null;
  }
}
