import {
  CACHE_KEY_PREFIXES,
  PROTECTED_KEY_PREFIXES,
} from './cache-key.constants';

/** True only for keys that are cache entries and safe to delete. */
export function isCacheKey(key: string): boolean {
  if (PROTECTED_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
    return false;
  }
  return CACHE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}
