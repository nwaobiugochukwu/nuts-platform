import type { HandoverStatus } from "@/api/dto/fulfillment";

const LABEL: Record<HandoverStatus, string> = {
  AWAITING_HANDOVER: "Awaiting handover",
  HANDED_OVER: "At the hub, to be checked",
  ACCEPTED: "Accepted",
  REJECTED: "Rejected",
  LATE: "Late",
  CANCELLED: "Cancelled",
};

const TONE: Record<HandoverStatus, string> = {
  AWAITING_HANDOVER: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  HANDED_OVER: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  ACCEPTED: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  REJECTED: "bg-red-500/10 text-red-700 dark:text-red-400",
  LATE: "bg-red-500/10 text-red-700 dark:text-red-400",
  CANCELLED: "bg-neutral-500/10 text-neutral-600 dark:text-neutral-400",
};

export function HandoverStatusBadge({ status }: { status: HandoverStatus }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE[status]}`}>
      {LABEL[status]}
    </span>
  );
}
