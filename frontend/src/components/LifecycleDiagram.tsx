import {
  CheckCircle2,
  GitBranch,
  Send,
  UserCheck,
  Zap,
} from "lucide-react";

const STAGES = [
  {
    index: "01",
    label: "Event",
    detail: "Signed webhook or manual trigger enters MINT",
    Icon: Zap,
  },
  {
    index: "02",
    label: "Decision",
    detail: "Rules evaluate payload with AND / OR branching",
    Icon: GitBranch,
  },
  {
    index: "03",
    label: "Automation",
    detail: "Outbound HTTPS webhooks run with retries",
    Icon: Send,
  },
  {
    index: "04",
    label: "Human Action",
    detail: "Workflow pauses cleanly for task approval",
    Icon: UserCheck,
  },
  {
    index: "05",
    label: "Outcome",
    detail: "Completed trace recorded with full context",
    Icon: CheckCircle2,
  },
];

export function LifecycleDiagram() {
  return (
    <div className="bg-white border border-[#E2E6E1] rounded-xl p-6 md:p-7">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-6">
        <div>
          <p className="text-xs font-medium text-[#5F6D67]">Execution lifecycle</p>
          <h2 className="text-base font-semibold text-[#15241F] mt-0.5">
            How every signal reaches an outcome
          </h2>
        </div>
        <p className="text-xs text-[#5F6D67]">
          Deterministic routing · Human-in-the-loop pause &amp; resume
        </p>
      </div>

      {/* Desktop connected SVG signal line */}
      <div className="relative">
        <svg
          className="hidden lg:block w-full h-8 -mb-5 pointer-events-none"
          viewBox="0 0 1000 32"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <line
            x1="100"
            y1="16"
            x2="900"
            y2="16"
            stroke="#DCE3DC"
            strokeWidth="2"
          />
          <line
            x1="100"
            y1="16"
            x2="900"
            y2="16"
            stroke="#153D32"
            strokeWidth="2"
            className="mint-flow-dash"
            opacity="0.7"
          />
        </svg>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {STAGES.map((stage, idx) => {
            const Icon = stage.Icon;
            const isFinal = idx === STAGES.length - 1;
            const isFirst = idx === 0;
            return (
              <div
                key={stage.index}
                className="relative flex flex-col gap-2.5 pt-2 lg:pt-0"
              >
                <div className="flex items-center gap-2.5">
                  <div
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-transform duration-200 ${
                      isFirst
                        ? "bg-[#153D32] text-[#70DDB0]"
                        : isFinal
                        ? "bg-[#E8F7F0] text-[#153D32] border border-[#BEE5D3]"
                        : "bg-[#F7F8F4] text-[#153D32] border border-[#E2E6E1]"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <span className="font-mono text-xs text-[#5F6D67] tabular-nums">
                    {stage.index}
                  </span>
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[#15241F]">
                    {stage.label}
                  </h3>
                  <p className="text-xs leading-relaxed text-[#5F6D67] mt-1">
                    {stage.detail}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
