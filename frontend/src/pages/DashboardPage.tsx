import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  CheckSquare,
  GitFork,
  Plus,
  Sparkles,
} from "lucide-react";
import { api } from "../api/endpoints";
import { LifecycleDiagram } from "../components/LifecycleDiagram";
import { StatusText } from "../components/StatusText";
import { EmptyState } from "../components/EmptyState";
import { formatRelativeTime, isToday, shortId } from "../utils/format";
import type { ExecutionSummary } from "../types/api";

interface ExecutionWithWorkflow extends ExecutionSummary {
  workflowName: string;
}

export function DashboardPage() {
  const navigate = useNavigate();

  const workflowsQuery = useQuery({
    queryKey: ["workflows"],
    queryFn: () => api.workflows.list(),
  });

  const tasksQuery = useQuery({
    queryKey: ["tasks", "my"],
    queryFn: () => api.tasks.listMine(),
  });

  const workflows = workflowsQuery.data ?? [];
  const tasks = tasksQuery.data ?? [];

  const executionsQuery = useQuery({
    queryKey: ["executions", "aggregated", workflows.map((w) => w.id).join(",")],
    enabled: workflows.length > 0,
    queryFn: async (): Promise<ExecutionWithWorkflow[]> => {
      const results = await Promise.all(
        workflows.map(async (wf) => {
          const list = await api.workflows.listExecutions(wf.id, { limit: 25 });
          return list.map((item) => ({ ...item, workflowName: wf.name }));
        })
      );
      return results
        .flat()
        .sort(
          (a, b) =>
            new Date(b.started_at ?? 0).getTime() -
            new Date(a.started_at ?? 0).getTime()
        );
    },
  });

  const executions = executionsQuery.data ?? [];
  const activeWorkflows = workflows.filter((w) => w.status === "published").length;
  const executionsToday = executions.filter((e) => isToday(e.started_at)).length;
  const completedCount = executions.filter((e) => e.status === "completed").length;
  const failedCount = executions.filter((e) => e.status === "failed").length;
  const pausedCount = executions.filter((e) => e.status === "paused").length;
  const pendingTasks = tasks.filter((t) => t.status === "pending");

  const isLoading = workflowsQuery.isLoading || tasksQuery.isLoading;

  return (
    <div className="space-y-8 mint-enter">
      {/* Hero section */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-2">
        <div className="max-w-2xl">
          <p className="text-sm font-medium text-[#153D32] mb-2">
            Turn events into outcomes
          </p>
          <h1 className="text-3xl sm:text-[38px] font-semibold tracking-[-0.025em] leading-[1.15] text-[#15241F]">
            From the first signal to the final outcome.
          </h1>
          <p className="text-[15px] text-[#5F6D67] leading-relaxed mt-3 max-w-xl">
            Connect business events, automated decisions and human actions into
            one seamless workflow.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => navigate("/workflows?create=1")}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Create Workflow</span>
          </button>
          <button
            type="button"
            onClick={() => navigate("/ai-studio")}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-[#153D32] bg-white border border-[#CBD3CC] hover:border-[#153D32] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-4 h-4" />
            <span>Explore AI Studio</span>
          </button>
        </div>
      </section>

      {/* Metrics row — single flat hairline strip, no nested boxes */}
      <section
        aria-label="Workspace metrics"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 bg-white border border-[#E2E6E1] rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-[#E2E6E1]"
      >
        {[
          { label: "Active workflows", value: activeWorkflows, detail: `${workflows.length} total` },
          { label: "Executions today", value: executionsToday, detail: `${executions.length} loaded` },
          { label: "Successful", value: completedCount, detail: "Completed runs" },
          { label: "Failed", value: failedCount, detail: "Need inspection" },
          { label: "Paused", value: pausedCount, detail: `${pendingTasks.length} my tasks` },
        ].map((metric) => (
          <div key={metric.label} className="px-5 py-4">
            <p className="text-xs text-[#5F6D67]">{metric.label}</p>
            <p className="text-2xl font-semibold text-[#15241F] mt-1 font-display tabular-nums">
              {isLoading || executionsQuery.isLoading ? "—" : metric.value}
            </p>
            <p className="text-[11px] text-[#5F6D67] mt-0.5 tabular-nums">
              {metric.detail}
            </p>
          </div>
        ))}
      </section>

      {/* Signature storytelling visual */}
      <LifecycleDiagram />

      {/* Lower operational grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Recent executions */}
        <section className="lg:col-span-7 bg-white border border-[#E2E6E1] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E2E6E1] flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[#15241F]">
                Recent executions
              </h2>
              <p className="text-xs text-[#5F6D67] mt-0.5">
                Aggregated across your tenant workflows
              </p>
            </div>
            <Link
              to="/executions"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#153D32] hover:underline whitespace-nowrap shrink-0"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {executionsQuery.isLoading || workflowsQuery.isLoading ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-10 rounded-lg bg-[#F0F3EF] animate-pulse"
                />
              ))}
            </div>
          ) : executions.length === 0 ? (
            <EmptyState
              Icon={Activity}
              title="No executions yet"
              description="Run a published workflow from the Workflows page or trigger it with a signed API webhook to see execution traces here."
              actionLabel="Go to Workflows"
              onAction={() => navigate("/workflows")}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-[#5F6D67] border-b border-[#E2E6E1] bg-[#FAFBFA]">
                  <tr>
                    <th className="py-2.5 px-6 font-medium">Run</th>
                    <th className="py-2.5 px-4 font-medium">Workflow</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-6 font-medium text-right">Started</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E6E1]">
                  {executions.slice(0, 6).map((exec) => (
                    <tr
                      key={exec.id}
                      onClick={() =>
                        navigate(`/executions/${exec.workflow_id}/${exec.id}`)
                      }
                      className="hover:bg-[#F7F8F4] cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-6 font-mono text-xs text-[#5F6D67] tabular-nums">
                        {shortId(exec.id)}
                      </td>
                      <td className="py-3 px-4 font-medium text-[#15241F] max-w-[220px] truncate">
                        {exec.workflowName}
                      </td>
                      <td className="py-3 px-4">
                        <StatusText status={exec.status} compact />
                      </td>
                      <td className="py-3 px-6 text-right text-xs text-[#5F6D67] tabular-nums whitespace-nowrap">
                        {formatRelativeTime(exec.started_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Pending tasks + recent workflows */}
        <div className="lg:col-span-5 space-y-6">
          <section className="bg-white border border-[#E2E6E1] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#E2E6E1] flex items-center justify-between gap-4">
              <h2 className="text-base font-semibold text-[#15241F]">
                Pending human tasks
              </h2>
              <Link
                to="/tasks"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#153D32] hover:underline whitespace-nowrap shrink-0"
              >
                <span>Open inbox</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            {tasksQuery.isLoading ? (
              <div className="p-6 space-y-2.5">
                <div className="h-10 rounded-lg bg-[#F0F3EF] animate-pulse" />
                <div className="h-10 rounded-lg bg-[#F0F3EF] animate-pulse" />
              </div>
            ) : pendingTasks.length === 0 ? (
              <div className="px-6 py-8 text-center">
                <CheckSquare className="w-5 h-5 text-[#5F6D67] mx-auto mb-2" />
                <p className="text-sm font-medium text-[#15241F]">All caught up</p>
                <p className="text-xs text-[#5F6D67] mt-1">
                  Tasks assigned to you from paused workflows appear here.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-[#E2E6E1]">
                {pendingTasks.slice(0, 4).map((task) => (
                  <li key={task.id}>
                    <Link
                      to="/tasks"
                      className="flex items-center justify-between gap-3 px-6 py-3.5 hover:bg-[#F7F8F4] transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#15241F] truncate">
                          {task.title}
                        </p>
                        <p className="text-xs text-[#5F6D67] mt-0.5">
                          {task.task_type} · {formatRelativeTime(task.created_at)}
                        </p>
                      </div>
                      <StatusText status={task.status} compact />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="bg-white border border-[#E2E6E1] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#E2E6E1] flex items-center justify-between gap-4">
              <h2 className="text-base font-semibold text-[#15241F]">
                Recent workflows
              </h2>
              <Link
                to="/workflows"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#153D32] hover:underline whitespace-nowrap shrink-0"
              >
                <span>Manage</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            {workflowsQuery.isLoading ? (
              <div className="p-6 space-y-2.5">
                <div className="h-10 rounded-lg bg-[#F0F3EF] animate-pulse" />
                <div className="h-10 rounded-lg bg-[#F0F3EF] animate-pulse" />
              </div>
            ) : workflows.length === 0 ? (
              <div className="px-6 py-8 text-center">
                <GitFork className="w-5 h-5 text-[#5F6D67] mx-auto mb-2" />
                <p className="text-sm font-medium text-[#15241F]">
                  No workflows created yet
                </p>
                <p className="text-xs text-[#5F6D67] mt-1">
                  Start with a blank workflow or map one in AI Studio.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-[#E2E6E1]">
                {workflows.slice(0, 4).map((wf) => (
                  <li key={wf.id}>
                    <Link
                      to={`/workflows/${wf.id}/builder`}
                      className="flex items-center justify-between gap-3 px-6 py-3.5 hover:bg-[#F7F8F4] transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#15241F] truncate">
                          {wf.name}
                        </p>
                        <p className="text-xs text-[#5F6D67] mt-0.5">
                          Trigger: {wf.trigger_type} · Updated{" "}
                          {formatRelativeTime(wf.updated_at)}
                        </p>
                      </div>
                      <StatusText status={wf.status} compact />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
