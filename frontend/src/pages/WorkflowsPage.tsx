import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Archive,
  Copy,
  GitFork,
  Pencil,
  Play,
  Plus,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import { StatusText } from "../components/StatusText";
import { EmptyState } from "../components/EmptyState";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useToast } from "../hooks/useToast";
import { formatRelativeTime } from "../utils/format";
import type { Workflow, WorkflowStatus } from "../types/api";

type FilterStatus = "all" | WorkflowStatus;

export function WorkflowsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<FilterStatus>("all");

  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createDesc, setCreateDesc] = useState("");

  const [renameTarget, setRenameTarget] = useState<Workflow | null>(null);
  const [renameName, setRenameName] = useState("");
  const [renameDesc, setRenameDesc] = useState("");

  const [archiveTarget, setArchiveTarget] = useState<Workflow | null>(null);

  const [executeTarget, setExecuteTarget] = useState<Workflow | null>(null);
  const [executePayload, setExecutePayload] = useState('{\n  "amount": 1500\n}');
  const [idempotencyKey, setIdempotencyKey] = useState("");

  useEffect(() => {
    if (searchParams.get("create") === "1") {
      setCreateOpen(true);
      searchParams.delete("create");
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const workflowsQuery = useQuery({
    queryKey: ["workflows"],
    queryFn: () => api.workflows.list(),
  });

  const workflows = workflowsQuery.data ?? [];

  const versionsMapQuery = useQuery({
    queryKey: ["workflows", "versions-map", workflows.map((w) => w.id).join(",")],
    enabled: workflows.length > 0,
    queryFn: async () => {
      const entries = await Promise.all(
        workflows.map(async (wf) => {
          const versions = await api.workflows.listVersions(wf.id);
          return [wf.id, versions[0]?.version_number ?? 1] as const;
        })
      );
      return Object.fromEntries(entries) as Record<string, number>;
    },
  });

  const execCountMapQuery = useQuery({
    queryKey: ["workflows", "exec-count-map", workflows.map((w) => w.id).join(",")],
    enabled: workflows.length > 0,
    queryFn: async () => {
      const entries = await Promise.all(
        workflows.map(async (wf) => {
          const runs = await api.workflows.listExecutions(wf.id, { limit: 100 });
          return [wf.id, runs.length] as const;
        })
      );
      return Object.fromEntries(entries) as Record<string, number>;
    },
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workflows.filter((wf) => {
      if (statusFilter !== "all" && wf.status !== statusFilter) return false;
      if (!q) return true;
      return (
        wf.name.toLowerCase().includes(q) ||
        (wf.description ?? "").toLowerCase().includes(q)
      );
    });
  }, [workflows, search, statusFilter]);

  const createMutation = useMutation({
    mutationFn: () =>
      api.workflows.create({
        name: createName.trim(),
        description: createDesc.trim() || null,
        trigger_type: "api",
      }),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["workflows"] });
      setCreateOpen(false);
      setCreateName("");
      setCreateDesc("");
      pushToast("success", "Workflow created", "Opening visual builder.");
      navigate(`/workflows/${created.id}/builder`);
    },
    onError: (err) => {
      pushToast(
        "error",
        "Unable to create workflow",
        err instanceof ApiError ? err.detail : "Unexpected error"
      );
    },
  });

  const renameMutation = useMutation({
    mutationFn: () => {
      if (!renameTarget) throw new Error("No workflow selected");
      return api.workflows.update(renameTarget.id, {
        name: renameName.trim(),
        description: renameDesc.trim() || null,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workflows"] });
      setRenameTarget(null);
      pushToast("success", "Workflow updated");
    },
    onError: (err) => {
      pushToast(
        "error",
        "Unable to update workflow",
        err instanceof ApiError ? err.detail : "Unexpected error"
      );
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: (id: string) => api.workflows.duplicate(id),
    onSuccess: (dup) => {
      queryClient.invalidateQueries({ queryKey: ["workflows"] });
      pushToast("success", "Workflow duplicated", `Created "${dup.name}".`);
    },
    onError: (err) => {
      pushToast(
        "error",
        "Unable to duplicate workflow",
        err instanceof ApiError ? err.detail : "Unexpected error"
      );
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => api.workflows.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workflows"] });
      setArchiveTarget(null);
      pushToast("success", "Workflow archived", "Execution history and audit logs were preserved.");
    },
    onError: (err) => {
      pushToast(
        "error",
        "Unable to archive workflow",
        err instanceof ApiError ? err.detail : "Unexpected error"
      );
    },
  });

  const executeMutation = useMutation({
    mutationFn: async () => {
      if (!executeTarget) throw new Error("No workflow selected");
      let parsed: unknown;
      try {
        parsed = JSON.parse(executePayload);
      } catch {
        throw new ApiError(400, "Trigger payload must be valid JSON");
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new ApiError(400, "Trigger payload must be a JSON object");
      }
      return api.workflows.execute(
        executeTarget.id,
        parsed as Record<string, unknown>,
        idempotencyKey.trim() || undefined
      );
    },
    onSuccess: (exec) => {
      queryClient.invalidateQueries({ queryKey: ["executions"] });
      queryClient.invalidateQueries({ queryKey: ["workflows", "exec-count-map"] });
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
      setExecuteTarget(null);
      setIdempotencyKey("");
      pushToast("success", "Execution started", `Status: ${exec.status}`);
      navigate(`/executions/${exec.workflow_id}/${exec.id}`);
    },
    onError: (err) => {
      pushToast(
        "error",
        "Execution failed",
        err instanceof ApiError ? err.detail : "Unexpected error"
      );
    },
  });

  return (
    <div className="space-y-6 mint-enter">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-[#15241F]">
            Workflows
          </h1>
          <p className="text-sm text-[#5F6D67] mt-1">
            Build, version, publish, and trigger event-driven automations.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => navigate("/ai-studio")}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-[#153D32] bg-white border border-[#CBD3CC] hover:border-[#153D32] rounded-lg transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4" />
            <span>AI Studio</span>
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Create Workflow</span>
          </button>
        </div>
      </div>

      {/* Filter & search bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#5F6D67] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search workflows by name or description..."
            className="w-full h-9 pl-9 pr-3 rounded-lg bg-white border border-[#E2E6E1] text-sm text-[#15241F] placeholder:text-[#8A9791] focus:border-[#153D32] focus:outline-none"
          />
        </div>

        <div
          role="tablist"
          aria-label="Filter by workflow status"
          className="inline-flex items-center gap-1 p-1 bg-[#ECEFE9] rounded-lg self-start"
        >
          {(["all", "published", "draft", "archived"] as FilterStatus[]).map(
            (item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={statusFilter === item}
                onClick={() => setStatusFilter(item)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap capitalize ${
                  statusFilter === item
                    ? "bg-white text-[#15241F] shadow-sm"
                    : "text-[#5F6D67] hover:text-[#15241F]"
                }`}
              >
                {item}
              </button>
            )
          )}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-[#E2E6E1] rounded-xl overflow-hidden">
        {workflowsQuery.isLoading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-12 rounded-lg bg-[#F0F3EF] animate-pulse"
              />
            ))}
          </div>
        ) : workflowsQuery.isError ? (
          <EmptyState
            Icon={GitFork}
            title="Could not load workflows"
            description={
              workflowsQuery.error instanceof ApiError
                ? workflowsQuery.error.detail
                : "Check that the backend API is reachable and try again."
            }
            actionLabel="Retry"
            onAction={() => workflowsQuery.refetch()}
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            Icon={GitFork}
            title={
              workflows.length === 0
                ? "Create your first workflow"
                : "No workflows match this filter"
            }
            description={
              workflows.length === 0
                ? "Define a trigger, branching conditions, outbound webhooks, and human approvals — or describe it in AI Studio."
                : "Try clearing your search query or switching status tabs."
            }
            actionLabel={workflows.length === 0 ? "Create Workflow" : "Reset filters"}
            onAction={() => {
              if (workflows.length === 0) {
                setCreateOpen(true);
              } else {
                setSearch("");
                setStatusFilter("all");
              }
            }}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-[#5F6D67] border-b border-[#E2E6E1] bg-[#FAFBFA]">
                <tr>
                  <th className="py-2.5 px-6 font-medium">Workflow</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Version</th>
                  <th className="py-2.5 px-4 font-medium text-right">Runs</th>
                  <th className="py-2.5 px-4 font-medium">Updated</th>
                  <th className="py-2.5 px-6 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6E1]">
                {filtered.map((wf) => (
                  <tr
                    key={wf.id}
                    className="hover:bg-[#FAFBFA] transition-colors"
                  >
                    <td className="py-3.5 px-6 max-w-[340px]">
                      <Link
                        to={`/workflows/${wf.id}/builder`}
                        className="font-medium text-[#15241F] hover:text-[#153D32] hover:underline block truncate"
                      >
                        {wf.name}
                      </Link>
                      {wf.description && (
                        <p className="text-xs text-[#5F6D67] truncate mt-0.5">
                          {wf.description}
                        </p>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusText status={wf.status} compact />
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-xs text-[#5F6D67] tabular-nums">
                      v{versionsMapQuery.data?.[wf.id] ?? 1}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-xs text-[#5F6D67] tabular-nums">
                      {execCountMapQuery.data?.[wf.id] ?? "—"}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#5F6D67] tabular-nums whitespace-nowrap">
                      {formatRelativeTime(wf.updated_at)}
                    </td>
                    <td className="py-3.5 px-6">
                      <div className="flex items-center justify-end gap-1">
                        {wf.status === "published" && (
                          <button
                            type="button"
                            onClick={() => setExecuteTarget(wf)}
                            title="Run workflow"
                            aria-label={`Run ${wf.name}`}
                            className="p-1.5 rounded-md text-[#153D32] hover:bg-[#E8F7F0] transition-colors"
                          >
                            <Play className="w-4 h-4" />
                          </button>
                        )}
                        {wf.status !== "archived" && (
                          <button
                            type="button"
                            onClick={() => {
                              setRenameTarget(wf);
                              setRenameName(wf.name);
                              setRenameDesc(wf.description ?? "");
                            }}
                            title="Rename workflow"
                            aria-label={`Rename ${wf.name}`}
                            className="p-1.5 rounded-md text-[#5F6D67] hover:text-[#15241F] hover:bg-[#ECEFE9] transition-colors"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => duplicateMutation.mutate(wf.id)}
                          title="Duplicate workflow"
                          aria-label={`Duplicate ${wf.name}`}
                          className="p-1.5 rounded-md text-[#5F6D67] hover:text-[#15241F] hover:bg-[#ECEFE9] transition-colors"
                        >
                          <Copy className="w-4 h-4" />
                        </button>
                        {wf.status !== "archived" && (
                          <button
                            type="button"
                            onClick={() => setArchiveTarget(wf)}
                            title="Archive workflow"
                            aria-label={`Archive ${wf.name}`}
                            className="p-1.5 rounded-md text-[#5F6D67] hover:text-[#B42318] hover:bg-[#FEE4E2] transition-colors"
                          >
                            <Archive className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#102B25]/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!createName.trim()) return;
              createMutation.mutate();
            }}
            className="bg-white border border-[#E2E6E1] rounded-xl w-full max-w-md p-6 shadow-xl mint-enter"
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-[#15241F]">
                Create workflow
              </h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label="Close"
                className="p-1 text-[#5F6D67] hover:text-[#15241F]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-[#15241F] mb-1">
                  Workflow name
                </label>
                <input
                  type="text"
                  required
                  maxLength={150}
                  value={createName}
                  onChange={(e) => setCreateName(e.target.value)}
                  placeholder="High-value invoice approval"
                  className="w-full h-10 px-3 rounded-lg border border-[#CBD3CC] text-sm focus:border-[#153D32] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-[#15241F] mb-1">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={createDesc}
                  onChange={(e) => setCreateDesc(e.target.value)}
                  placeholder="Optional summary of what this automation does"
                  className="w-full px-3 py-2 rounded-lg border border-[#CBD3CC] text-sm focus:border-[#153D32] focus:outline-none resize-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-3 mt-6">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 text-sm font-medium text-[#15241F] bg-white border border-[#E2E6E1] rounded-lg hover:bg-[#F7F8F4]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={createMutation.isPending || !createName.trim()}
                className="px-4 py-2 text-sm font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg disabled:opacity-60"
              >
                {createMutation.isPending ? "Creating..." : "Create & open builder"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#102B25]/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!renameName.trim()) return;
              renameMutation.mutate();
            }}
            className="bg-white border border-[#E2E6E1] rounded-xl w-full max-w-md p-6 shadow-xl mint-enter"
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-[#15241F]">
                Edit workflow details
              </h2>
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                aria-label="Close"
                className="p-1 text-[#5F6D67] hover:text-[#15241F]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-[#15241F] mb-1">
                  Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={150}
                  value={renameName}
                  onChange={(e) => setRenameName(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-[#CBD3CC] text-sm focus:border-[#153D32] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-[#15241F] mb-1">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={renameDesc}
                  onChange={(e) => setRenameDesc(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#CBD3CC] text-sm focus:border-[#153D32] focus:outline-none resize-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-3 mt-6">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-4 py-2 text-sm font-medium text-[#15241F] bg-white border border-[#E2E6E1] rounded-lg hover:bg-[#F7F8F4]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={renameMutation.isPending || !renameName.trim()}
                className="px-4 py-2 text-sm font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg disabled:opacity-60"
              >
                {renameMutation.isPending ? "Saving..." : "Save changes"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Execute Modal */}
      {executeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#102B25]/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              executeMutation.mutate();
            }}
            className="bg-white border border-[#E2E6E1] rounded-xl w-full max-w-lg p-6 shadow-xl mint-enter"
          >
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-semibold text-[#15241F]">
                  Execute workflow
                </h2>
                <p className="text-xs text-[#5F6D67] mt-0.5">
                  {executeTarget.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExecuteTarget(null)}
                aria-label="Close"
                className="p-1 text-[#5F6D67] hover:text-[#15241F]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-[#15241F] mb-1">
                  Event payload (JSON)
                </label>
                <textarea
                  rows={6}
                  value={executePayload}
                  onChange={(e) => setExecutePayload(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#CBD3CC] font-mono text-xs focus:border-[#153D32] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-[#15241F] mb-1">
                  Idempotency key (optional)
                </label>
                <input
                  type="text"
                  maxLength={255}
                  value={idempotencyKey}
                  onChange={(e) => setIdempotencyKey(e.target.value)}
                  placeholder="req-2026-001"
                  className="w-full h-10 px-3 rounded-lg border border-[#CBD3CC] font-mono text-xs focus:border-[#153D32] focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-3 mt-6">
              <button
                type="button"
                onClick={() => setExecuteTarget(null)}
                className="px-4 py-2 text-sm font-medium text-[#15241F] bg-white border border-[#E2E6E1] rounded-lg hover:bg-[#F7F8F4]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={executeMutation.isPending}
                className="px-4 py-2 text-sm font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg disabled:opacity-60"
              >
                {executeMutation.isPending ? "Running..." : "Start execution"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Archive confirmation */}
      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title="Archive workflow?"
        description={`"${archiveTarget?.name ?? ""}" will become read-only and cannot be edited or published. Its execution history and audit logs are preserved (safe soft-delete).`}
        confirmLabel="Archive"
        destructive
        loading={archiveMutation.isPending}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={() => {
          if (archiveTarget) archiveMutation.mutate(archiveTarget.id);
        }}
      />
    </div>
  );
}
