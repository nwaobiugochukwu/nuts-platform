const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * Payment verification timeline: the workflow waits the first interval, verifies, and on a payment
 * that is still pending waits the next (wider) interval and verifies again. The last check is the
 * final attempt: a payment still unresolved after it is flagged for a person.
 * Total span is about 31 hours and 15 minutes.
 */
export const PAYMENT_VERIFICATION_INTERVALS_MS: readonly number[] = [
  15 * MINUTE_MS,
  1 * HOUR_MS,
  6 * HOUR_MS,
  24 * HOUR_MS,
];

export const PAYMENT_VERIFICATION_MAX_ATTEMPTS =
  PAYMENT_VERIFICATION_INTERVALS_MS.length;
