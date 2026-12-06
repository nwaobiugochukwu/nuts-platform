import type { StoreDropOffStatus } from "@/api/dto/fulfillment";

const LABEL: Record<StoreDropOffStatus, string> = {
  AWAITING_DROP_OFF: "Awaiting drop-off",
  DROPPED_OFF: "At NUTS House, to be checked",
  ACCEPTED: "Accepted",
  REJECTED: "Rejected",
  LATE: "Late",
  CANCELLED: "Cancelled",
};

const TONE: Record<StoreDropOffStatus, string> = {
  AWAITING_DROP_OFF: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  DROPPED_OFF: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  ACCEPTED: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  REJECTED: "bg-red-500/10 text-red-700 dark:text-red-400",
  LATE: "bg-red-500/10 text-red-700 dark:text-red-400",
  CANCELLED: "bg-neutral-500/10 text-neutral-600 dark:text-neutral-400",
};

export function DropOffStatusBadge({ status }: { status: StoreDropOffStatus }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE[status]}`}>
      {LABEL[status]}
    </span>
  );
}
