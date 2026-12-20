import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy, Plus, Trash2, X } from "lucide-react";
import type { ConditionOperator } from "../../types/api";
import type { MintFlowNode } from "./graphTransform";
import { getApiBaseUrl } from "../../api/client";
import { api } from "../../api/endpoints";
import { useToast } from "../../hooks/useToast";

const OPERATORS: ConditionOperator[] = [
  "==",
  "!=",
  ">",
  ">=",
  "<",
  "<=",
  "contains",
  "starts_with",
  "is_empty",
];

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];

interface ConditionRule {
  field: string;
  operator: ConditionOperator;
  value?: unknown;
}

function parseJsonValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null") return null;
  if (trimmed !== "" && !Number.isNaN(Number(trimmed))) return Number(trimmed);
  return raw;
}

export function NodeInspector({
  node,
  tenantId,
  workflowId,
  readOnly,
  onChange,
  onDelete,
  onClose,
}: {
  node: MintFlowNode;
  tenantId: string;
  workflowId: string;
  readOnly: boolean;
  onChange: (updated: Partial<MintFlowNode["data"]>) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { pushToast } = useToast();
  const config = node.data.config ?? {};
  const [jsonError, setJsonError] = useState<string | null>(null);

  const usersQuery = useQuery({
    queryKey: ["tenant", "users"],
    queryFn: () => api.users.list({ active_only: true, limit: 100 }),
    enabled: node.data.node_type === "task",
  });
  const tenantUsers = usersQuery.data ?? [];
  const currentAssignee = typeof config.assigned_to === "string" ? config.assigned_to : "";
  const assigneeInList =
    !currentAssignee || tenantUsers.some((u) => u.id === currentAssignee);

  const updateConfig = (patch: Record<string, unknown>) => {
    onChange({ config: { ...config, ...patch } });
  };

  const webhookEndpoint = `${getApiBaseUrl()}/api/v1/webhooks/${tenantId}/${workflowId}`;

  const rawConditions: ConditionRule[] = Array.isArray(config.conditions)
    ? (config.conditions as ConditionRule[])
    : [
        {
          field: String(config.field ?? "amount"),
          operator: (config.operator as ConditionOperator) ?? ">",
          value: config.value ?? 1000,
        },
      ];

  const logic = String(config.logic ?? config.logical_operator ?? "AND").toUpperCase();

  const updateJsonField = (key: string, text: string) => {
    try {
      const parsed = JSON.parse(text);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        setJsonError(`${key} must be a JSON object`);
        return;
      }
      setJsonError(null);
      updateConfig({ [key]: parsed });
    } catch {
      setJsonError(`Invalid JSON in ${key}`);
    }
  };

  return (
    <aside className="w-[316px] shrink-0 bg-white border-l border-[#E2E6E1] flex flex-col overflow-hidden">
      <div className="px-4 py-3.5 border-b border-[#E2E6E1] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-[#5F6D67] capitalize">
            {node.data.node_type} inspector
          </p>
          <h2 className="text-sm font-semibold text-[#15241F] truncate">
            {node.data.name}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="p-1 text-[#5F6D67] hover:text-[#15241F] rounded-md"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Identity */}
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-[#15241F] mb-1">
              Display name
            </label>
            <input
              type="text"
              disabled={readOnly}
              value={node.data.name}
              onChange={(e) => onChange({ name: e.target.value })}
              className="w-full h-9 px-3 rounded-lg border border-[#CBD3CC] text-sm disabled:bg-[#F7F8F4] focus:border-[#153D32] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#15241F] mb-1">
              Node key
            </label>
            <input
              type="text"
              disabled
              value={node.data.node_key}
              className="w-full h-9 px-3 rounded-lg border border-[#E2E6E1] bg-[#F7F8F4] font-mono text-xs text-[#5F6D67]"
            />
          </div>
        </div>

        {/* Trigger */}
        {node.data.node_type === "trigger" && (
          <div className="space-y-3 pt-4 border-t border-[#E2E6E1]">
            <div>
              <label className="block text-xs font-medium text-[#15241F] mb-1">
                Event type
              </label>
              <input
                type="text"
                disabled={readOnly}
                value={String(config.event ?? "api")}
                onChange={(e) => updateConfig({ event: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-[#CBD3CC] font-mono text-xs disabled:bg-[#F7F8F4]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#15241F] mb-1">
                Public webhook URL
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  readOnly
                  value={webhookEndpoint}
                  className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-[#E2E6E1] bg-[#F7F8F4] font-mono text-[11px] text-[#5F6D67]"
                />
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(webhookEndpoint);
                    pushToast("info", "Webhook URL copied");
                  }}
                  aria-label="Copy webhook URL"
                  className="h-9 px-2.5 rounded-lg border border-[#E2E6E1] text-[#153D32] hover:bg-[#F7F8F4] shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[11px] text-[#5F6D67] mt-1.5 leading-relaxed">
                Requires <span className="font-mono">X-MINT-Timestamp</span>,{" "}
                <span className="font-mono">X-MINT-Signature</span>, and{" "}
                <span className="font-mono">Idempotency-Key</span> headers.
              </p>
            </div>
          </div>
        )}

        {/* Condition */}
        {node.data.node_type === "condition" && (
          <div className="space-y-3 pt-4 border-t border-[#E2E6E1]">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-[#15241F]">
                Match logic
              </label>
              <div className="inline-flex p-0.5 bg-[#ECEFE9] rounded-md">
                {["AND", "OR"].map((op) => (
                  <button
                    key={op}
                    type="button"
                    disabled={readOnly}
                    onClick={() => updateConfig({ logic: op, conditions: rawConditions })}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                      logic === op
                        ? "bg-white text-[#15241F] shadow-sm"
                        : "text-[#5F6D67]"
                    }`}
                  >
                    {op}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              {rawConditions.map((rule, idx) => (
                <div
                  key={idx}
                  className="p-2.5 rounded-lg bg-[#F7F8F4] border border-[#E2E6E1] space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-[#5F6D67]">
                      Rule {idx + 1}
                    </span>
                    {rawConditions.length > 1 && !readOnly && (
                      <button
                        type="button"
                        onClick={() =>
                          updateConfig({
                            logic,
                            conditions: rawConditions.filter((_, i) => i !== idx),
                          })
                        }
                        className="text-[#B42318] hover:underline text-[11px]"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    disabled={readOnly}
                    placeholder="field (e.g. amount)"
                    value={rule.field}
                    onChange={(e) => {
                      const next = rawConditions.map((r, i) =>
                        i === idx ? { ...r, field: e.target.value } : r
                      );
                      updateConfig({ logic, conditions: next });
                    }}
                    className="w-full h-8 px-2.5 rounded-md bg-white border border-[#CBD3CC] font-mono text-xs"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      disabled={readOnly}
                      value={rule.operator}
                      onChange={(e) => {
                        const next = rawConditions.map((r, i) =>
                          i === idx
                            ? { ...r, operator: e.target.value as ConditionOperator }
                            : r
                        );
                        updateConfig({ logic, conditions: next });
                      }}
                      className="h-8 px-2 rounded-md bg-white border border-[#CBD3CC] font-mono text-xs"
                    >
                      {OPERATORS.map((op) => (
                        <option key={op} value={op}>
                          {op}
                        </option>
                      ))}
                    </select>
                    {rule.operator !== "is_empty" && (
                      <input
                        type="text"
                        disabled={readOnly}
                        placeholder="value"
                        value={rule.value === undefined ? "" : String(rule.value)}
                        onChange={(e) => {
                          const next = rawConditions.map((r, i) =>
                            i === idx
                              ? { ...r, value: parseJsonValue(e.target.value) }
                              : r
                          );
                          updateConfig({ logic, conditions: next });
                        }}
                        className="h-8 px-2.5 rounded-md bg-white border border-[#CBD3CC] font-mono text-xs"
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>

            {!readOnly && (
              <button
                type="button"
                onClick={() =>
                  updateConfig({
                    logic,
                    conditions: [
                      ...rawConditions,
                      { field: "", operator: "==", value: "" },
                    ],
                  })
                }
                className="w-full h-8 inline-flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#CBD3CC] text-xs font-medium text-[#153D32] hover:border-[#153D32]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add rule</span>
              </button>
            )}
          </div>
        )}

        {/* Webhook */}
        {node.data.node_type === "webhook" && (
          <div className="space-y-3 pt-4 border-t border-[#E2E6E1]">
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-medium text-[#15241F] mb-1">
                  Method
                </label>
                <select
                  disabled={readOnly}
                  value={String(config.method ?? "POST").toUpperCase()}
                  onChange={(e) => updateConfig({ method: e.target.value })}
                  className="w-full h-9 px-2 rounded-lg border border-[#CBD3CC] font-mono text-xs"
                >
                  {HTTP_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#15241F] mb-1">
                  Timeout (s)
                </label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  disabled={readOnly}
                  value={Number(config.timeout_seconds ?? config.timeout ?? 15)}
                  onChange={(e) =>
                    updateConfig({ timeout_seconds: Number(e.target.value) || 15 })
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-[#CBD3CC] font-mono text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#15241F] mb-1">
                  Retries
                </label>
                <input
                  type="number"
                  min={0}
                  max={3}
                  disabled={readOnly}
                  value={Number(config.retries ?? 2)}
                  onChange={(e) =>
                    updateConfig({ retries: Number(e.target.value) || 0 })
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-[#CBD3CC] font-mono text-xs tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#15241F] mb-1">
                Destination URL (HTTPS)
              </label>
              <input
                type="url"
                disabled={readOnly}
                value={String(config.url ?? "")}
                onChange={(e) => updateConfig({ url: e.target.value })}
                placeholder="https://api.example.com/hook"
                className="w-full h-9 px-3 rounded-lg border border-[#CBD3CC] font-mono text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#15241F] mb-1">
                Headers (JSON)
              </label>
              <textarea
                rows={3}
                disabled={readOnly}
                key={`headers-${node.id}`}
                defaultValue={JSON.stringify(config.headers ?? {}, null, 2)}
                onBlur={(e) => updateJsonField("headers", e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-[#CBD3CC] font-mono text-[11px]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#15241F] mb-1">
                Request body (JSON, supports &#123;&#123;key&#125;&#125;)
              </label>
              <textarea
                rows={4}
                disabled={readOnly}
                key={`body-${node.id}`}
                defaultValue={JSON.stringify(config.body ?? {}, null, 2)}
                onBlur={(e) => updateJsonField("body", e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-[#CBD3CC] font-mono text-[11px]"
              />
            </div>
          </div>
        )}

        {/* Task */}
        {node.data.node_type === "task" && (
          <div className="space-y-3 pt-4 border-t border-[#E2E6E1]">
            <div>
              <label className="block text-xs font-medium text-[#15241F] mb-1">
                Task title
              </label>
              <input
                type="text"
                disabled={readOnly}
                value={String(config.title ?? "")}
                onChange={(e) => updateConfig({ title: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-[#CBD3CC] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#15241F] mb-1">
                Task type
              </label>
              <input
                type="text"
                disabled={readOnly}
                value={String(config.task_type ?? "approval")}
                onChange={(e) => updateConfig({ task_type: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-[#CBD3CC] font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#15241F] mb-1">
                Description
              </label>
              <textarea
                rows={2}
                disabled={readOnly}
                value={String(config.description ?? "")}
                onChange={(e) => updateConfig({ description: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[#CBD3CC] text-xs resize-none"
              />
            </div>
            <div>
              <label
                htmlFor={`task-assignee-${node.id}`}
                className="block text-xs font-medium text-[#15241F] mb-1"
              >
                Assignee
              </label>
              <select
                id={`task-assignee-${node.id}`}
                disabled={readOnly || usersQuery.isLoading}
                value={currentAssignee}
                onChange={(e) =>
                  updateConfig({ assigned_to: e.target.value || undefined })
                }
                className="w-full h-9 px-2.5 rounded-lg border border-[#CBD3CC] bg-white text-xs text-[#15241F] disabled:bg-[#F7F8F4] focus:border-[#153D32] focus:outline-none"
              >
                <option value="">Unassigned</option>
                {tenantUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.email})
                  </option>
                ))}
                {!assigneeInList && currentAssignee && (
                  <option value={currentAssignee}>
                    Unknown / inactive user ({currentAssignee.slice(0, 8)}…)
                  </option>
                )}
              </select>
              {usersQuery.isError && (
                <p className="text-[11px] text-[#B42318] mt-1">
                  Could not load tenant users. Check API availability.
                </p>
              )}
              {!usersQuery.isError && !usersQuery.isLoading && !currentAssignee && (
                <p className="text-[11px] text-[#5F6D67] mt-1">
                  Unassigned tasks will not appear in any user&apos;s personal task inbox.
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-[#15241F] mb-1">
                Form schema (JSON)
              </label>
              <textarea
                rows={5}
                disabled={readOnly}
                key={`form-${node.id}`}
                defaultValue={JSON.stringify(config.form_data ?? {}, null, 2)}
                onBlur={(e) => updateJsonField("form_data", e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-[#CBD3CC] font-mono text-[11px]"
              />
            </div>
          </div>
        )}

        {jsonError && (
          <p className="text-xs text-[#B42318] bg-[#FEE4E2] border border-[#FECDCA] rounded-lg px-3 py-2">
            {jsonError}
          </p>
        )}
      </div>

      {!readOnly && (
        <div className="p-4 border-t border-[#E2E6E1]">
          <button
            type="button"
            onClick={onDelete}
            className="w-full h-9 inline-flex items-center justify-center gap-2 rounded-lg border border-[#FECDCA] text-[#B42318] hover:bg-[#FEE4E2] text-xs font-medium transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete node</span>
          </button>
        </div>
      )}
    </aside>
  );
}
