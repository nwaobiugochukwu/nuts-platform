/**
 * Messages that tell other processes to drop their in-process (L1) copies of cache entries.
 *
 * Redis holds the shared copy and is cleared by whoever changes the data, but each process also
 * keeps a few seconds of hot entries in memory. Without this message a change made by one process
 * stays visible in the others until that short timer runs out. It is a hint on Redis pub/sub:
 * best effort, and the timer remains the backstop if one is lost.
 */
export const CACHE_INVALIDATION_CHANNEL = 'nuts:cache:invalidate';

/** More keys than this are sent as "everything": cheaper than a huge message, and always safe. */
export const MAX_KEYS_PER_INVALIDATION = 200;

export interface CacheInvalidation {
  /** The process that made the change, so it ignores its own message. */
  from: string;
  keys?: string[];
  pattern?: string;
  all?: true;
}

export function encodeInvalidation(message: CacheInvalidation): string {
  return JSON.stringify(message);
}

/** The message, or null if it is not a well-formed invalidation. */
export function parseInvalidation(raw: string): CacheInvalidation | null {
  try {
    const value = JSON.parse(raw) as Partial<CacheInvalidation> | null;
    if (!value || typeof value !== 'object' || typeof value.from !== 'string') {
      return null;
    }
    if (value.all === true) return { from: value.from, all: true };
    if (typeof value.pattern === 'string') {
      return { from: value.from, pattern: value.pattern };
    }
    if (
      Array.isArray(value.keys) &&
      value.keys.every((key) => typeof key === 'string')
    ) {
      return { from: value.from, keys: value.keys };
    }
    return null;
  } catch {
    return null;
  }
}

/** A Redis-style glob (only `*` is special here) as a regular expression. */
export function globToRegExp(pattern: string): RegExp {
  return new RegExp(
    `^${pattern
      .split('*')
      .map((segment) => segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
  );
}
