import { DomainEvents } from './domain-events.constants';

/**
 * Operations events report on the messaging pipeline itself. They must never report on
 * themselves: an ops event that is dead-lettered or marked DEAD would otherwise publish another
 * ops event, which could die the same way, forever.
 */
const OPS_EVENT_TYPES: ReadonlySet<string> = new Set([
  DomainEvents.DLQ_MESSAGE_DEAD_LETTERED,
  DomainEvents.OUTBOX_EVENT_DEAD,
  DomainEvents.OUTBOX_EVENT_STALLED,
]);

export function isOpsEvent(eventType: string | undefined | null): boolean {
  return !!eventType && OPS_EVENT_TYPES.has(eventType);
}

const MAX_SUMMARY_LENGTH = 200;

/**
 * A short, safe description of an error for an operations event: the message with email
 * addresses, long digit runs and long token-like strings blanked out, cut to 200 characters.
 * Error messages from the database or a provider can echo the data that failed, so nothing is
 * passed through untouched.
 */
export function summarizeError(error: unknown): string {
  const raw =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? error.message
        : 'Unknown error';
  return raw
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, '[token]')
    .replace(/\d{6,}/g, '[number]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_SUMMARY_LENGTH);
}
