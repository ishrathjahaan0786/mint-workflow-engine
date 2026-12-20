import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Activity, RefreshCw } from "lucide-react";
import { api } from "../api/endpoints";
import { StatusText } from "../components/StatusText";
import { EmptyState } from "../components/EmptyState";
import { formatDateTime, formatDuration, shortId } from "../utils/format";
import type { ExecutionStatus, ExecutionSummary } from "../types/api";

interface ExecutionRow extends ExecutionSummary {
  workflowName: string;
}

type StatusFilter = "all" | ExecutionStatus;

const PAGE_SIZE = 20;

export function ExecutionsPage() {
  const navigate = useNavigate();
  const [workflowFilter, setWorkflowFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [page, setPage] = useState(0);

  const workflowsQuery = useQuery({
    queryKey: ["workflows"],
    queryFn: () => api.workflows.list(),
  });

  const workflows = workflowsQuery.data ?? [];

  const workflowNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const wf of workflows) map.set(wf.id, wf.name);
    return map;
  }, [workflows]);

  const executionsQuery = useQuery({
    queryKey: ["executions", "global", workflowFilter, statusFilter, page],
    queryFn: () =>
      api.executions.list({
        skip: page * PAGE_SIZE,
        limit: PAGE_SIZE,
        status: statusFilter === "all" ? undefined : statusFilter,
        workflow_id: workflowFilter === "all" ? undefined : workflowFilter,
      }),
  });

  const rows: ExecutionRow[] = useMemo(() => {
    return (executionsQuery.data ?? []).map((item) => ({
      ...item,
      workflowName: workflowNameMap.get(item.workflow_id) ?? shortId(item.workflow_id),
    }));
  }, [executionsQuery.data, workflowNameMap]);

  return (
    <div className="space-y-6 mint-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-[#15241F]">
            Executions
          </h1>
          <p className="text-sm text-[#5F6D67] mt-1">
            Inspect every workflow journey, node input/output, and paused human action.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            workflowsQuery.refetch();
            executionsQuery.refetch();
          }}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#15241F] bg-white border border-[#E2E6E1] hover:border-[#153D32] rounded-lg self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <select
          aria-label="Filter by workflow"
          value={workflowFilter}
          onChange={(e) => {
            setWorkflowFilter(e.target.value);
            setPage(0);
          }}
          className="h-9 px-3 rounded-lg bg-white border border-[#E2E6E1] text-sm text-[#15241F] max-w-xs"
        >
          <option value="all">All workflows</option>
          {workflows.map((wf) => (
            <option key={wf.id} value={wf.id}>
              {wf.name}
            </option>
          ))}
        </select>

        <div
          role="tablist"
          aria-label="Filter by execution status"
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#ECEFE9] rounded-lg self-start"
        >
          {(["all", "completed", "paused", "failed", "running", "queued"] as StatusFilter[]).map(
            (st) => (
              <button
                key={st}
                type="button"
                role="tab"
                aria-selected={statusFilter === st}
                onClick={() => {
                  setStatusFilter(st);
                  setPage(0);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? "bg-white text-[#15241F] shadow-sm"
                    : "text-[#5F6D67] hover:text-[#15241F]"
                }`}
              >
                {st}
              </button>
            )
          )}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-[#E2E6E1] rounded-xl overflow-hidden">
        {workflowsQuery.isLoading || executionsQuery.isLoading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-12 rounded-lg bg-[#F0F3EF] animate-pulse"
              />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            Icon={Activity}
            title="No executions found"
            description="Trigger a published workflow from the Workflows page or via a signed webhook to see execution timelines here."
            actionLabel="Go to Workflows"
            onAction={() => navigate("/workflows")}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-[#5F6D67] border-b border-[#E2E6E1] bg-[#FAFBFA]">
                <tr>
                  <th className="py-2.5 px-6 font-medium">Execution ID</th>
                  <th className="py-2.5 px-4 font-medium">Workflow</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Started</th>
                  <th className="py-2.5 px-4 font-medium">Completed</th>
                  <th className="py-2.5 px-6 font-medium text-right">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6E1]">
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() =>
                      navigate(`/executions/${row.workflow_id}/${row.id}`)
                    }
                    className="hover:bg-[#F7F8F4] cursor-pointer transition-colors"
                  >
                    <td className="py-3.5 px-6 font-mono text-xs text-[#153D32] tabular-nums">
                      {shortId(row.id)}
                    </td>
                    <td className="py-3.5 px-4 font-medium text-[#15241F] max-w-[260px] truncate">
                      {row.workflowName}
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusText status={row.status} compact />
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#5F6D67] tabular-nums whitespace-nowrap">
                      {formatDateTime(row.started_at)}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#5F6D67] tabular-nums whitespace-nowrap">
                      {formatDateTime(row.completed_at)}
                    </td>
                    <td className="py-3.5 px-6 text-right font-mono text-xs text-[#5F6D67] tabular-nums whitespace-nowrap">
                      {formatDuration(row.started_at, row.completed_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex items-center justify-between px-6 py-3 border-t border-[#E2E6E1] bg-[#FAFBFA] text-xs text-[#5F6D67]">
              <span className="tabular-nums">Page {page + 1}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="px-3 py-1 rounded-md border border-[#E2E6E1] bg-white text-[#15241F] disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={rows.length < PAGE_SIZE}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1 rounded-md border border-[#E2E6E1] bg-white text-[#15241F] disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
