/**
 * Redis pub/sub channel carrying the outbox wake-up hint. The message has no event data (only a
 * timestamp for debugging); it just tells every process that runs the relay to poll now.
 */
export const OUTBOX_WAKE_CHANNEL = 'nuts:outbox:wake';

/** A hint that takes longer than this to publish is abandoned; the next poll covers it. */
export const OUTBOX_WAKE_PUBLISH_TIMEOUT_MS = 500;
