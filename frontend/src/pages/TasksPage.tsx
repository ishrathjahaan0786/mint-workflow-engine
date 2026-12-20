import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { CheckCircle2, CheckSquare, UserPlus, XCircle } from "lucide-react";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import { useToast } from "../hooks/useToast";
import { StatusText } from "../components/StatusText";
import { formatDateTime, shortId } from "../utils/format";
import type { TaskFormField, TaskRecord, TaskStatus } from "../types/api";

type TaskFilter = "pending" | "completed" | "rejected" | "all";

export function TasksPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [filter, setFilter] = useState<TaskFilter>("pending");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [formValues, setFormValues] = useState<Record<string, unknown>>({});
  const [reassignUserId, setReassignUserId] = useState("");

  const tasksQuery = useQuery({
    queryKey: ["tasks", "my"],
    queryFn: () => api.tasks.listMine(),
  });

  const usersQuery = useQuery({
    queryKey: ["tenant", "users"],
    queryFn: () => api.users.list({ active_only: true, limit: 100 }),
    enabled: user?.role === "admin",
  });

  const workflowsQuery = useQuery({
    queryKey: ["workflows"],
    queryFn: () => api.workflows.list(),
  });

  const executionsQuery = useQuery({
    queryKey: ["executions", "lookup"],
    queryFn: () => api.executions.list({ limit: 100 }),
  });

  const executionWorkflowMap = useMemo(() => {
    const wfNameById = new Map<string, string>();
    for (const wf of workflowsQuery.data ?? []) {
      wfNameById.set(wf.id, wf.name);
    }
    const map = new Map<string, { workflowId: string; workflowName: string }>();
    for (const ex of executionsQuery.data ?? []) {
      const name = wfNameById.get(ex.workflow_id);
      if (name) {
        map.set(ex.id, { workflowId: ex.workflow_id, workflowName: name });
      }
    }
    return map;
  }, [workflowsQuery.data, executionsQuery.data]);

  const allTasks = tasksQuery.data ?? [];

  const filtered = useMemo(() => {
    if (filter === "all") return allTasks;
    return allTasks.filter((t) => t.status === (filter as TaskStatus));
  }, [allTasks, filter]);

  const activeTask: TaskRecord | null =
    filtered.find((t) => t.id === selectedTaskId) ?? filtered[0] ?? null;

  const fields: TaskFormField[] = Array.isArray(activeTask?.form_data?.fields)
    ? activeTask!.form_data.fields!
    : [];

  const decisionMutation = useMutation({
    mutationFn: async (decision: "completed" | "rejected") => {
      if (!activeTask) throw new Error("No task selected");
      const payload: Record<string, unknown> = {};
      for (const field of fields) {
        if (formValues[field.name] !== undefined && formValues[field.name] !== "") {
          payload[field.name] = formValues[field.name];
        }
      }
      if (decision === "completed") {
        return api.tasks.complete(activeTask.id, payload);
      }
      return api.tasks.reject(activeTask.id, payload);
    },
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
      queryClient.invalidateQueries({ queryKey: ["executions"] });
      setFormValues({});
      pushToast(
        "success",
        updated.status === "completed" ? "Task completed" : "Task rejected",
        "The associated workflow execution has resumed."
      );
    },
    onError: (err) => {
      pushToast(
        "error",
        "Unable to submit decision",
        err instanceof ApiError ? err.detail : "Unexpected error"
      );
    },
  });

  const reassignMutation = useMutation({
    mutationFn: async () => {
      if (!activeTask) throw new Error("No task selected");
      if (!reassignUserId.trim()) throw new ApiError(400, "Target user UUID is required");
      return api.tasks.reassign(activeTask.id, reassignUserId.trim());
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
      setReassignUserId("");
      pushToast("success", "Task reassigned");
    },
    onError: (err) => {
      pushToast(
        "error",
        "Reassignment failed",
        err instanceof ApiError ? err.detail : "Unexpected error"
      );
    },
  });

  return (
    <div className="space-y-6 mint-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-[#15241F]">
            Task inbox
          </h1>
          <p className="text-sm text-[#5F6D67] mt-1">
            Human approvals and review actions that resume paused workflow runs.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Filter tasks by status"
          className="inline-flex items-center gap-1 p-1 bg-[#ECEFE9] rounded-lg self-start"
        >
          {(["pending", "completed", "rejected", "all"] as TaskFilter[]).map(
            (item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={filter === item}
                onClick={() => {
                  setFilter(item);
                  setSelectedTaskId(null);
                  setFormValues({});
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                  filter === item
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

      {tasksQuery.isLoading ? (
        <div className="h-64 rounded-xl bg-white border border-[#E2E6E1] animate-pulse" />
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-[#E2E6E1] rounded-xl p-10 flex flex-col items-center text-center">
          <div className="w-11 h-11 rounded-xl bg-[#E8F7F0] text-[#153D32] flex items-center justify-center mb-4">
            <CheckSquare className="w-5 h-5" />
          </div>
          <h2 className="text-base font-semibold text-[#15241F]">
            {filter === "pending"
              ? "All clear. No pending tasks assigned to you."
              : `No ${filter === "all" ? "" : `${filter} `}tasks`}
          </h2>
          <p className="text-sm text-[#5F6D67] mt-1.5 max-w-md leading-relaxed">
            When a workflow requires your input or approval, your tasks will appear here.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 mt-5">
            <Link
              to="/"
              className="px-4 py-2 text-xs font-medium text-[#15241F] bg-white border border-[#CBD3CC] hover:border-[#153D32] rounded-lg"
            >
              Back to Dashboard
            </Link>
            <Link
              to="/workflows"
              className="px-4 py-2 text-xs font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg"
            >
              Go to Workflows
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Task list */}
          <div className="lg:col-span-5 bg-white border border-[#E2E6E1] rounded-xl overflow-hidden divide-y divide-[#E2E6E1]">
            {filtered.map((task) => {
              const isSelected = activeTask?.id === task.id;
              return (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => {
                    setSelectedTaskId(task.id);
                    setFormValues({});
                  }}
                  className={`w-full text-left px-5 py-4 transition-colors ${
                    isSelected ? "bg-[#F0F7F4]" : "hover:bg-[#FAFBFA]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-[#15241F] truncate">
                      {task.title}
                    </p>
                    <StatusText status={task.status} compact />
                  </div>
                  <p className="text-xs text-[#5F6D67] mt-1 truncate">
                    {executionWorkflowMap.get(task.execution_id)?.workflowName ??
                      `Run ${shortId(task.execution_id)}`}{" "}
                    · {task.task_type} · {formatDateTime(task.created_at)}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Task detail */}
          {activeTask && (
            <section className="lg:col-span-7 bg-white border border-[#E2E6E1] rounded-xl p-6 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E2E6E1]">
                <div>
                  <p className="text-xs font-medium text-[#5F6D67]">
                    {activeTask.task_type}
                  </p>
                  <h2 className="text-lg font-semibold text-[#15241F] mt-0.5">
                    {activeTask.title}
                  </h2>
                  {activeTask.description && (
                    <p className="text-sm text-[#5F6D67] mt-1.5 leading-relaxed">
                      {activeTask.description}
                    </p>
                  )}
                </div>
                <StatusText status={activeTask.status} />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <p className="text-[#5F6D67]">Workflow / Execution</p>
                  <p className="text-[#15241F] mt-0.5 tabular-nums truncate">
                    {(() => {
                      const info = executionWorkflowMap.get(activeTask.execution_id);
                      if (!info) {
                        return <span className="font-mono">{shortId(activeTask.execution_id)}</span>;
                      }
                      return (
                        <Link
                          to={`/executions/${info.workflowId}/${activeTask.execution_id}`}
                          className="text-[#153D32] hover:underline font-medium"
                        >
                          {info.workflowName}
                        </Link>
                      );
                    })()}
                  </p>
                </div>
                <div>
                  <p className="text-[#5F6D67]">Created</p>
                  <p className="text-[#15241F] mt-0.5 tabular-nums">
                    {formatDateTime(activeTask.created_at)}
                  </p>
                </div>
                <div>
                  <p className="text-[#5F6D67]">Completed</p>
                  <p className="text-[#15241F] mt-0.5 tabular-nums">
                    {formatDateTime(activeTask.completed_at)}
                  </p>
                </div>
              </div>

              {activeTask.status === "pending" ? (
                <div className="space-y-5 pt-2">
                  {fields.length > 0 && (
                    <div className="space-y-4">
                      <h3 className="text-sm font-semibold text-[#15241F]">
                        Required response fields
                      </h3>
                      {fields.map((field) => (
                        <div key={field.name}>
                          <label className="block text-xs font-medium text-[#15241F] mb-1">
                            {field.label ?? field.name}
                            {field.required && (
                              <span className="text-[#B42318] ml-0.5">*</span>
                            )}
                          </label>
                          {Array.isArray(field.options) && field.options.length > 0 ? (
                            <select
                              value={String(formValues[field.name] ?? "")}
                              onChange={(e) =>
                                setFormValues((prev) => ({
                                  ...prev,
                                  [field.name]: e.target.value,
                                }))
                              }
                              className="w-full h-10 px-3 rounded-lg border border-[#CBD3CC] text-sm bg-white focus:border-[#153D32] focus:outline-none"
                            >
                              <option value="">Select an option...</option>
                              {field.options.map((opt) => (
                                <option key={String(opt)} value={String(opt)}>
                                  {String(opt)}
                                </option>
                              ))}
                            </select>
                          ) : field.type === "boolean" ? (
                            <select
                              value={
                                formValues[field.name] === undefined
                                  ? ""
                                  : String(formValues[field.name])
                              }
                              onChange={(e) =>
                                setFormValues((prev) => ({
                                  ...prev,
                                  [field.name]: e.target.value === "true",
                                }))
                              }
                              className="w-full h-10 px-3 rounded-lg border border-[#CBD3CC] text-sm bg-white"
                            >
                              <option value="">Select...</option>
                              <option value="true">True</option>
                              <option value="false">False</option>
                            </select>
                          ) : field.type === "number" ? (
                            <input
                              type="number"
                              value={String(formValues[field.name] ?? "")}
                              onChange={(e) =>
                                setFormValues((prev) => ({
                                  ...prev,
                                  [field.name]:
                                    e.target.value === ""
                                      ? undefined
                                      : Number(e.target.value),
                                }))
                              }
                              className="w-full h-10 px-3 rounded-lg border border-[#CBD3CC] text-sm font-mono tabular-nums"
                            />
                          ) : (
                            <input
                              type="text"
                              value={String(formValues[field.name] ?? "")}
                              onChange={(e) =>
                                setFormValues((prev) => ({
                                  ...prev,
                                  [field.name]: e.target.value,
                                }))
                              }
                              className="w-full h-10 px-3 rounded-lg border border-[#CBD3CC] text-sm"
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <button
                      type="button"
                      disabled={decisionMutation.isPending}
                      onClick={() => decisionMutation.mutate("completed")}
                      className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Complete task</span>
                    </button>
                    <button
                      type="button"
                      disabled={decisionMutation.isPending}
                      onClick={() => decisionMutation.mutate("rejected")}
                      className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#B42318] bg-white border border-[#FECDCA] hover:bg-[#FEE4E2] rounded-lg disabled:opacity-60"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Reject task</span>
                    </button>
                  </div>

                  {user?.role === "admin" && (
                    <div className="pt-5 border-t border-[#E2E6E1]">
                      <label
                        htmlFor="task-reassign-select"
                        className="block text-xs font-medium text-[#15241F] mb-1.5"
                      >
                        Admin reassign
                      </label>
                      <div className="flex gap-2">
                        <select
                          id="task-reassign-select"
                          value={reassignUserId}
                          onChange={(e) => setReassignUserId(e.target.value)}
                          className="flex-1 h-9 px-2.5 rounded-lg border border-[#CBD3CC] bg-white text-xs text-[#15241F]"
                        >
                          <option value="">Select active tenant user...</option>
                          {(usersQuery.data ?? []).map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name} ({u.email})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={reassignMutation.isPending || !reassignUserId.trim()}
                          onClick={() => reassignMutation.mutate()}
                          className="inline-flex items-center gap-1.5 px-3.5 h-9 text-xs font-medium text-[#153D32] bg-white border border-[#CBD3CC] hover:border-[#153D32] rounded-lg disabled:opacity-50 whitespace-nowrap"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>Reassign</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="pt-2 space-y-2">
                  <p className="text-xs font-medium text-[#5F6D67]">
                    Recorded response
                  </p>
                  <pre className="p-3 rounded-lg bg-[#F7F8F4] border border-[#E2E6E1] font-mono text-xs text-[#15241F] overflow-x-auto">
                    {JSON.stringify(activeTask.response_data ?? {}, null, 2)}
                  </pre>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
