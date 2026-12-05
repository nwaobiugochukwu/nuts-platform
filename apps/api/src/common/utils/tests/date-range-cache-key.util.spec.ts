import { parseDateRange, rangeCacheKey } from '../date-range.util';

describe('rangeCacheKey', () => {
  it('is the same for the same range asked for twice within a minute', () => {
    // "The last 30 days" ends at the current millisecond, so two requests never build identical bounds.
    const first = parseDateRange(undefined, undefined, 30);
    const later = new Date(Date.now() + 7);
    const second = {
      start: new Date(first.start.getTime() + 7),
      end: later,
    };

    expect(first.end.getTime()).not.toBe(second.end.getTime());
    expect(rangeCacheKey(first.start, first.end)).toBe(
      rangeCacheKey(first.start, new Date(first.end.getTime() + 7)),
    );
  });

  it('rounds each bound down to the minute', () => {
    const key = rangeCacheKey(
      new Date('2026-12-01T10:15:42.123Z'),
      new Date('2026-12-02T10:15:59.999Z'),
    );

    expect(key).toBe('2026-12-01T10:15:00.000Z:2026-12-02T10:15:00.000Z');
  });

  it('keeps different ranges apart', () => {
    const end = new Date('2026-12-02T10:15:00.000Z');

    expect(rangeCacheKey(new Date('2026-11-02T10:15:00.000Z'), end)).not.toBe(
      rangeCacheKey(new Date('2026-11-03T10:15:00.000Z'), end),
    );
  });

  it('moves on to a new entry in the next minute', () => {
    const start = new Date('2026-12-01T10:00:00.000Z');

    expect(rangeCacheKey(start, new Date('2026-12-02T10:15:59.000Z'))).not.toBe(
      rangeCacheKey(start, new Date('2026-12-02T10:16:01.000Z')),
    );
  });
});
