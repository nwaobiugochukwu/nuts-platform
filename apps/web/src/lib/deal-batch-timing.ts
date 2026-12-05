/**
 * How long the deals requests wait to collect more product ids before they are sent.
 *
 * It used to wait 400 ms (and up to 1.5 s while ids kept arriving), so a shelf that rendered once
 * still waited almost half a second for a request that was never going to get company. Ids from
 * components that render in the same moment arrive within a frame of each other, so a short window
 * keeps them in one request without making anyone wait.
 */
export const DEAL_BATCH_WINDOW_MS = 20;
/** However many ids keep arriving, the request goes out at the latest this long after the first one. */
export const DEAL_BATCH_MAX_WAIT_MS = 100;

/** The delay before sending, given how long ago the first id of this batch was queued. */
export function dealBatchDelay(elapsedMs: number): number {
  const remaining = Math.max(0, DEAL_BATCH_MAX_WAIT_MS - Math.max(0, elapsedMs));
  return Math.min(DEAL_BATCH_WINDOW_MS, remaining);
}
