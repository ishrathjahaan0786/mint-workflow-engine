import {
  Archive,
  CheckCircle2,
  Clock,
  FileEdit,
  GitBranch,
  Loader2,
  PauseCircle,
  XCircle,
} from "lucide-react";

type KnownStatus =
  | "draft"
  | "published"
  | "archived"
  | "superseded"
  | "queued"
  | "running"
  | "waiting"
  | "paused"
  | "completed"
  | "failed"
  | "pending"
  | "rejected";

const STATUS_META: Record<
  KnownStatus,
  { label: string; colorClass: string; Icon: typeof CheckCircle2; spin?: boolean }
> = {
  published: {
    label: "Published",
    colorClass: "text-[#146C43]",
    Icon: CheckCircle2,
  },
  completed: {
    label: "Completed",
    colorClass: "text-[#146C43]",
    Icon: CheckCircle2,
  },
  draft: {
    label: "Draft",
    colorClass: "text-[#8A5200]",
    Icon: FileEdit,
  },
  superseded: {
    label: "Superseded",
    colorClass: "text-[#5F6D67]",
    Icon: GitBranch,
  },
  archived: {
    label: "Archived",
    colorClass: "text-[#5F6D67]",
    Icon: Archive,
  },
  paused: {
    label: "Paused",
    colorClass: "text-[#9A5800]",
    Icon: PauseCircle,
  },
  waiting: {
    label: "Waiting on task",
    colorClass: "text-[#9A5800]",
    Icon: Clock,
  },
  pending: {
    label: "Pending",
    colorClass: "text-[#9A5800]",
    Icon: Clock,
  },
  queued: {
    label: "Queued",
    colorClass: "text-[#0B5D8C]",
    Icon: Clock,
  },
  running: {
    label: "Running",
    colorClass: "text-[#0B5D8C]",
    Icon: Loader2,
    spin: true,
  },
  failed: {
    label: "Failed",
    colorClass: "text-[#B42318]",
    Icon: XCircle,
  },
  rejected: {
    label: "Rejected",
    colorClass: "text-[#B42318]",
    Icon: XCircle,
  },
};

export function StatusText({ status, compact = false }: { status: string; compact?: boolean }) {
  const meta = STATUS_META[status as KnownStatus] ?? {
    label: status.charAt(0).toUpperCase() + status.slice(1),
    colorClass: "text-[#5F6D67]",
    Icon: Clock,
  };
  const { Icon } = meta;

  return (
    <span
      className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${
        compact ? "text-xs" : "text-[13px]"
      } ${meta.colorClass}`}
    >
      <Icon className={`w-3.5 h-3.5 shrink-0 ${meta.spin ? "animate-spin" : ""}`} />
      <span>{meta.label}</span>
    </span>
  );
}
