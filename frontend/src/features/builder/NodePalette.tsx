import { GitBranch, Send, UserCheck, Zap } from "lucide-react";
import type { NodeType } from "../../types/api";

const PALETTE_ITEMS: Array<{
  type: NodeType;
  label: string;
  description: string;
  Icon: typeof Zap;
  iconStyle: string;
}> = [
  {
    type: "trigger",
    label: "Trigger",
    description: "Starts workflow on signed webhook or API call",
    Icon: Zap,
    iconStyle: "bg-[#153D32] text-[#70DDB0]",
  },
  {
    type: "condition",
    label: "Condition",
    description: "Route true / false using AND or OR rules",
    Icon: GitBranch,
    iconStyle: "bg-[#FEF3C7] text-[#92400E]",
  },
  {
    type: "webhook",
    label: "Webhook",
    description: "Send HTTPS request with retries & templating",
    Icon: Send,
    iconStyle: "bg-[#E0F2FE] text-[#075985]",
  },
  {
    type: "task",
    label: "Human task",
    description: "Pause run until approved or rejected",
    Icon: UserCheck,
    iconStyle: "bg-[#E8F7F0] text-[#153D32]",
  },
];

export function NodePalette({
  readOnly,
  onAddNode,
}: {
  readOnly: boolean;
  onAddNode: (type: NodeType) => void;
}) {
  return (
    <aside className="w-[236px] shrink-0 bg-white border-r border-[#E2E6E1] flex flex-col overflow-y-auto">
      <div className="px-4 py-3.5 border-b border-[#E2E6E1]">
        <h2 className="text-xs font-semibold text-[#15241F]">Node palette</h2>
        <p className="text-[11px] text-[#5F6D67] mt-0.5">
          {readOnly ? "Create a draft to edit nodes" : "Drag onto canvas or click to add"}
        </p>
      </div>

      <div className="p-3 space-y-2">
        {PALETTE_ITEMS.map(({ type, label, description, Icon, iconStyle }) => (
          <button
            key={type}
            type="button"
            disabled={readOnly}
            draggable={!readOnly}
            onDragStart={(e) => {
              e.dataTransfer.setData("application/mint-node-type", type);
              e.dataTransfer.effectAllowed = "move";
            }}
            onClick={() => onAddNode(type)}
            className="w-full text-left p-3 rounded-xl border border-[#E2E6E1] bg-white hover:border-[#153D32] hover:bg-[#FAFBFA] transition-colors flex items-start gap-2.5 disabled:opacity-50 disabled:cursor-not-allowed cursor-grab active:cursor-grabbing"
          >
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${iconStyle}`}
            >
              <Icon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#15241F]">{label}</p>
              <p className="text-[11px] text-[#5F6D67] leading-snug mt-0.5">
                {description}
              </p>
            </div>
          </button>
        ))}
      </div>

      <div className="mt-auto p-4 border-t border-[#E2E6E1] text-[11px] text-[#5F6D67] space-y-1.5 leading-relaxed">
        <p className="font-medium text-[#15241F]">Validation rules</p>
        <p>· Exactly one Trigger node</p>
        <p>· Conditions require true &amp; false branches</p>
        <p>· No cycles or unreachable nodes</p>
      </div>
    </aside>
  );
}
