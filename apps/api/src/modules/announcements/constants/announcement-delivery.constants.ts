import { AnnouncementAudience } from '@prisma/client';

/** Recipients notified per chunk; also how often the fan-out checkpoints its progress. */
export const DELIVERY_BATCH_SIZE = 200;

/**
 * Wall-clock budget of one fan-out run. Kept below the queue handler timeout (30 s) so a run stops
 * cleanly and hands the rest to a continuation instead of being raced by a retry.
 */
export const FANOUT_TIME_BUDGET_MS = 20_000;

/** A PUBLISHING announcement whose last checkpoint is older than this is treated as abandoned and published again. */
export const PUBLISHING_LEASE_MS = 15 * 60 * 1000;

/** In-app destinations an announcement of each audience may link to. */
export const ANNOUNCEMENT_DESTINATIONS: Record<
  AnnouncementAudience,
  ReadonlySet<string>
> = {
  [AnnouncementAudience.CUSTOMERS]: new Set([
    '/',
    '/product',
    '/search',
    '/cart',
    '/order',
    '/account/following',
  ]),
  [AnnouncementAudience.VENDORS]: new Set([
    '/vendor/product',
    '/vendor/order',
    '/vendor/analytic',
    '/vendor/discount',
    '/vendor/setting',
    '/vendor/notifications',
    '/vendor/wallet',
  ]),
  // Retained only so existing campaigns remain readable in the audit history.
  [AnnouncementAudience.ADMINISTRATORS]: new Set(),
};
