import { Handle, Position, type NodeProps } from "@xyflow/react";
import { GitBranch, Send, UserCheck, Zap } from "lucide-react";
import type { MintFlowNode } from "./graphTransform";

const BRANCH_LIST: Record<string, Array<{ id: string; label: string; color: string }>> = {
  trigger: [{ id: "default", label: "Next", color: "#153D32" }],
  condition: [
    { id: "true", label: "true", color: "#146C43" },
    { id: "false", label: "false", color: "#B42318" },
  ],
  webhook: [
    { id: "success", label: "success", color: "#146C43" },
    { id: "failure", label: "failure", color: "#B42318" },
  ],
  task: [
    { id: "completed", label: "completed", color: "#146C43" },
    { id: "rejected", label: "rejected", color: "#B42318" },
  ],
};

function summarizeConfig(type: string, config: Record<string, unknown>): string {
  if (type === "trigger") {
    return `Event: ${String(config.event ?? "api")}`;
  }
  if (type === "condition") {
    const conds = Array.isArray(config.conditions) ? config.conditions : [config];
    const first = conds[0] as Record<string, unknown> | undefined;
    if (!first || !first.field) return "Configure expression";
    const logic = conds.length > 1 ? ` (+${conds.length - 1} ${String(config.logic ?? "AND")})` : "";
    if (first.operator === "is_empty") {
      return `${String(first.field)} is empty${logic}`;
    }
    return `${String(first.field)} ${String(first.operator ?? "==")} ${String(first.value ?? "")}${logic}`;
  }
  if (type === "webhook") {
    const method = String(config.method ?? "POST").toUpperCase();
    const url = String(config.url ?? "");
    return url ? `${method} ${url.replace(/^https?:\/\//, "")}` : `${method} URL required`;
  }
  if (type === "task") {
    return `${String(config.task_type ?? "approval")} · ${String(config.title ?? "Task")}`;
  }
  return "";
}

export function WorkflowNodeCard({ data, selected }: NodeProps<MintFlowNode>) {
  const { node_type, name, node_key, config } = data;

  const isTrigger = node_type === "trigger";
  const branches = BRANCH_LIST[node_type] ?? BRANCH_LIST.trigger;

  const Icon =
    node_type === "trigger"
      ? Zap
      : node_type === "condition"
      ? GitBranch
      : node_type === "webhook"
      ? Send
      : UserCheck;

  const typeLabel =
    node_type === "trigger"
      ? "Trigger"
      : node_type === "condition"
      ? "Condition"
      : node_type === "webhook"
      ? "Webhook"
      : "Human task";

  const accentBg =
    node_type === "trigger"
      ? "bg-[#153D32] text-[#70DDB0]"
      : node_type === "condition"
      ? "bg-[#FEF3C7] text-[#92400E]"
      : node_type === "webhook"
      ? "bg-[#E0F2FE] text-[#075985]"
      : "bg-[#E8F7F0] text-[#153D32]";

  return (
    <div
      className={`w-[244px] rounded-xl bg-white border transition-shadow ${
        selected
          ? "border-[#153D32] ring-2 ring-[#153D32]/20 shadow-md"
          : "border-[#D6DCD6] shadow-sm hover:border-[#9DB0A6]"
      }`}
    >
      {/* Incoming handle (not for trigger) */}
      {!isTrigger && (
        <Handle
          type="target"
          position={Position.Left}
          className="!w-2.5 !h-2.5 !bg-white !border-2 !border-[#153D32]"
        />
      )}

      {/* Header */}
      <div className="px-3.5 pt-3 pb-2.5 flex items-center gap-2.5">
        <div
          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${accentBg}`}
        >
          <Icon className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-medium text-[#5F6D67] leading-tight">
            {typeLabel}
          </p>
          <p className="text-sm font-semibold text-[#15241F] truncate leading-snug">
            {name}
          </p>
        </div>
      </div>

      {/* Config summary */}
      <div className="px-3.5 pb-2.5 border-b border-[#EEF1ED]">
        <p className="font-mono text-[11px] text-[#5F6D67] truncate">
          {summarizeConfig(node_type, config)}
        </p>
      </div>

      {/* Footer with explicit outgoing branch handles */}
      <div className="px-3.5 py-2 flex flex-col gap-1.5 relative">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-mono text-[#8A9791] truncate">{node_key}</span>
        </div>
        <div className="flex flex-col items-end gap-1.5 -mr-3.5">
          {branches.map((branch) => (
            <div
              key={branch.id}
              className="relative flex items-center justify-end pr-3.5 h-5"
            >
              <span
                className="font-mono text-[10px] font-medium"
                style={{ color: branch.color }}
              >
                {branch.label}
              </span>
              <Handle
                type="source"
                position={Position.Right}
                id={branch.id}
                style={{
                  background: branch.color,
                  borderColor: "#FFFFFF",
                }}
                className="!w-2.5 !h-2.5 !border-2 !right-[-5px]"
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
