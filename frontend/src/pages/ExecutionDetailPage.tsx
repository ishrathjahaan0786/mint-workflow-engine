import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  PauseCircle,
  UserCheck,
} from "lucide-react";
import { api } from "../api/endpoints";
import { StatusText } from "../components/StatusText";
import { formatDateTime, formatDuration, shortId } from "../utils/format";

export function ExecutionDetailPage() {
  const { workflowId = "", executionId = "" } = useParams();
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const workflowQuery = useQuery({
    queryKey: ["workflows", workflowId],
    queryFn: () => api.workflows.get(workflowId),
    enabled: Boolean(workflowId),
  });

  const detailQuery = useQuery({
    queryKey: ["executions", workflowId, executionId],
    queryFn: () => api.workflows.getExecution(workflowId, executionId),
    enabled: Boolean(workflowId && executionId),
  });

  const toggle = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (detailQuery.isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-20 rounded-xl bg-white border border-[#E2E6E1] animate-pulse" />
        <div className="h-64 rounded-xl bg-white border border-[#E2E6E1] animate-pulse" />
      </div>
    );
  }

  const execution = detailQuery.data;
  if (!execution) {
    return (
      <div className="bg-white border border-[#E2E6E1] rounded-xl p-10 text-center">
        <p className="text-base font-semibold text-[#15241F]">
          Execution not found
        </p>
        <Link
          to="/executions"
          className="inline-block mt-4 px-4 py-2 text-sm font-medium text-white bg-[#153D32] rounded-lg"
        >
          Back to Executions
        </Link>
      </div>
    );
  }

  const nodes = execution.node_executions ?? [];

  return (
    <div className="space-y-6 mint-enter">
      <div>
        <Link
          to="/executions"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5F6D67] hover:text-[#153D32] mb-3"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Executions</span>
        </Link>

        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-[-0.02em] text-[#15241F]">
              {workflowQuery.data?.name ?? "Workflow execution"}
            </h1>
            <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#5F6D67] mt-1.5">
              <span className="font-mono tabular-nums">{execution.id}</span>
              <span aria-hidden="true">·</span>
              <StatusText status={execution.status} compact />
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                Started {formatDateTime(execution.started_at)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {formatDuration(execution.started_at, execution.completed_at)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Prominent paused human action banner */}
      {execution.status === "paused" && (
        <div className="bg-[#FEF3C7] border border-[#FDE68A] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <PauseCircle className="w-5 h-5 text-[#92400E] shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-[#92400E]">
                Waiting on human action
              </p>
              <p className="text-xs text-[#92400E]/90 mt-0.5 leading-relaxed">
                This execution paused at a task node. Approve or reject the
                assigned task to continue the workflow.
              </p>
            </div>
          </div>
          <Link
            to="/tasks"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg whitespace-nowrap shrink-0"
          >
            <UserCheck className="w-3.5 h-3.5" />
            <span>Open Task Inbox</span>
          </Link>
        </div>
      )}

      {/* Prominent error banner */}
      {execution.status === "failed" && execution.error_message && (
        <div className="bg-[#FEE4E2] border border-[#FECDCA] rounded-xl p-5 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-[#B42318] shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-[#B42318]">
              Execution failed
            </p>
            <p className="text-xs font-mono text-[#B42318] mt-1 leading-relaxed">
              {execution.error_message}
            </p>
          </div>
        </div>
      )}

      {/* Success banner */}
      {execution.status === "completed" && (
        <div className="bg-[#E8F7F0] border border-[#BEE5D3] rounded-xl p-4 flex items-center gap-3 text-sm text-[#153D32]">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Workflow completed cleanly across {nodes.length} executed steps.</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Visual vertical timeline */}
        <section className="lg:col-span-8 bg-white border border-[#E2E6E1] rounded-xl p-6">
          <h2 className="text-base font-semibold text-[#15241F] mb-5">
            Execution timeline
          </h2>

          {nodes.length === 0 ? (
            <p className="text-sm text-[#5F6D67] py-6">
              No node execution steps recorded yet.
            </p>
          ) : (
            <ol className="relative space-y-4">
              {nodes.map((step, index) => {
                const isExpanded =
                  expandedIds.has(step.id) ||
                  step.status === "failed" ||
                  step.status === "waiting";
                const stepNum = String(index + 1).padStart(2, "0");

                return (
                  <li key={step.id} className="relative flex gap-4">
                    {/* Vertical connector line */}
                    {index < nodes.length - 1 && (
                      <div
                        aria-hidden="true"
                        className="absolute left-[15px] top-8 -bottom-4 w-px bg-[#E2E6E1]"
                      />
                    )}

                    <div
                      className={`w-8 h-8 rounded-lg flex items-center justify-center font-mono text-xs font-medium shrink-0 z-10 tabular-nums border ${
                        step.status === "failed"
                          ? "bg-[#FEE4E2] border-[#FECDCA] text-[#B42318]"
                          : step.status === "waiting"
                          ? "bg-[#FEF3C7] border-[#FDE68A] text-[#92400E]"
                          : step.status === "completed"
                          ? "bg-[#E8F7F0] border-[#BEE5D3] text-[#153D32]"
                          : "bg-[#F7F8F4] border-[#E2E6E1] text-[#15241F]"
                      }`}
                    >
                      {stepNum}
                    </div>

                    <div
                      className={`flex-1 min-w-0 rounded-xl border ${
                        step.status === "failed"
                          ? "border-[#FECDCA] bg-[#FFF8F7]"
                          : step.status === "waiting"
                          ? "border-[#FDE68A] bg-[#FFFDF5]"
                          : "border-[#E2E6E1] bg-white"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggle(step.id)}
                        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-[#15241F]">
                              {step.node_name
                                ? `${stepNum} · ${step.node_name}`
                                : `Step ${stepNum}`}
                            </span>
                            {step.node_type ? (
                              <span className="text-xs font-medium text-[#5F6D67] capitalize">
                                {step.node_type}
                              </span>
                            ) : (
                              <span className="font-mono text-xs text-[#5F6D67]">
                                Node {shortId(step.node_id)}
                              </span>
                            )}
                            <span className="text-[#CBD3CC]" aria-hidden="true">
                              ·
                            </span>
                            <StatusText status={step.status} compact />
                          </div>
                          <p className="text-[11px] text-[#5F6D67] mt-0.5 tabular-nums">
                            {formatDateTime(step.started_at)} · Duration{" "}
                            {formatDuration(step.started_at, step.completed_at)} ·
                            Attempt {step.attempt_number}
                          </p>
                        </div>
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4 text-[#5F6D67] shrink-0" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-[#5F6D67] shrink-0" />
                        )}
                      </button>

                      {isExpanded && (
                        <div className="px-4 pb-4 pt-1 border-t border-[#EEF1ED] space-y-3">
                          {step.error_message && (
                            <div className="rounded-lg bg-[#FEE4E2] px-3 py-2 text-xs font-mono text-[#B42318]">
                              {step.error_message}
                            </div>
                          )}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div>
                              <p className="text-[11px] font-medium text-[#5F6D67] mb-1">
                                Input data
                              </p>
                              <pre className="p-2.5 rounded-lg bg-[#F7F8F4] border border-[#E2E6E1] font-mono text-[11px] text-[#15241F] overflow-x-auto max-h-48">
                                {JSON.stringify(step.input_data ?? {}, null, 2)}
                              </pre>
                            </div>
                            <div>
                              <p className="text-[11px] font-medium text-[#5F6D67] mb-1">
                                Output data
                              </p>
                              <pre className="p-2.5 rounded-lg bg-[#F7F8F4] border border-[#E2E6E1] font-mono text-[11px] text-[#15241F] overflow-x-auto max-h-48">
                                {JSON.stringify(step.output_data ?? {}, null, 2)}
                              </pre>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        {/* Payload & context sidebar */}
        <aside className="lg:col-span-4 space-y-5">
          <div className="bg-white border border-[#E2E6E1] rounded-xl p-5">
            <h2 className="text-sm font-semibold text-[#15241F] mb-2">
              Trigger payload
            </h2>
            <pre className="p-3 rounded-lg bg-[#F7F8F4] border border-[#E2E6E1] font-mono text-[11px] text-[#15241F] overflow-x-auto max-h-60">
              {JSON.stringify(execution.trigger_payload ?? {}, null, 2)}
            </pre>
          </div>
          <div className="bg-white border border-[#E2E6E1] rounded-xl p-5">
            <h2 className="text-sm font-semibold text-[#15241F] mb-2">
              Execution context
            </h2>
            <pre className="p-3 rounded-lg bg-[#F7F8F4] border border-[#E2E6E1] font-mono text-[11px] text-[#15241F] overflow-x-auto max-h-72">
              {JSON.stringify(execution.execution_context ?? {}, null, 2)}
            </pre>
          </div>
        </aside>
      </div>
    </div>
  );
}
