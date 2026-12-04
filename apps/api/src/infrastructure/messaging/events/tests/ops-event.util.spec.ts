import { isOpsEvent, summarizeError } from '../ops-event.util';

describe('ops-event.util', () => {
  it('knows the ops events and nothing else', () => {
    expect(isOpsEvent('dlq.message_dead_lettered')).toBe(true);
    expect(isOpsEvent('outbox.event_dead')).toBe(true);
    expect(isOpsEvent('outbox.event_stalled')).toBe(true);
    expect(isOpsEvent('order.shipped')).toBe(false);
    expect(isOpsEvent(undefined)).toBe(false);
  });

  it('redacts emails, long numbers and token-like strings and cuts the text short', () => {
    const summary = summarizeError(
      new Error(
        'Unique constraint on ada@example.com card 4111111111111111 token abcdefghijklmnopqrstuvwxyz0123',
      ),
    );
    expect(summary).toBe(
      'Unique constraint on [email] card [number] token [token]',
    );
    expect(summarizeError('word '.repeat(100))).toHaveLength(200);
    expect(summarizeError(undefined)).toBe('Unknown error');
  });
});
