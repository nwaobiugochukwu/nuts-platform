/** Wishlist rows read (and notified) per chunk; also how often a run checkpoints. */
export const WISHLIST_CHUNK_SIZE = 500;

/** Notifications created at the same time within a chunk (each one is a few queries). */
export const WISHLIST_CONCURRENCY = 20;

/**
 * Wall-clock budget of one run. Kept below the queue handler timeout (30 s) so a run stops cleanly
 * and hands the rest to a continuation instead of being raced by a retry.
 */
export const WISHLIST_TIME_BUDGET_MS = 20_000;
