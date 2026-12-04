/** Refund reconcile polling: one poll every five minutes, at most 25 polls (about two hours). */
export const REFUND_POLL_INTERVAL_MS = 5 * 60 * 1000;
export const REFUND_MAX_POLLS = 25;
