/**
 * The consumer groups of the events program. Pure constants (no Nest imports) so that the process
 * entry point, the specs and the docs share one table.
 *
 * A consumer domain is a `modules/<domain>/<domain>-consumers.module.ts` wiring module (or, for
 * `workflow-start`, `infrastructure/workflows/workflow-start.module.ts`). `EventsModule` maps each
 * domain to its module; each domain belongs to exactly one group, and a spec proves it.
 *
 * `EVENTS_GROUPS` (a comma-separated list, empty or unset = every group) picks the groups a
 * process runs, so one image can be split into several events processes (docker compose profile
 * `split`). Run each group in at most one process type, and run the groups together or apart,
 * never both; the queues are unchanged, so splitting moves work, it does not change it.
 */
export const CONSUMER_DOMAINS = [
  'orders',
  'fulfillment',
  'payments',
  'wallets',
  'notifications',
  'ops-alerts',
  'products',
  'platform',
  'reviews',
  'referrals',
  'tracking',
  'audit',
  'workflow-start',
  'users',
  'announcements',
  'cart',
] as const;
export type ConsumerDomain = (typeof CONSUMER_DOMAINS)[number];

export const EVENT_GROUPS = {
  /** payment-webhook, order-confirmation-email, refund-events, wallet-ledger, refund-reconcile and payment-verification triggers. */
  payments: ['payments', 'wallets'],
  /** order lifecycle: stock-release, voucher-release, order-payment-expiry trigger, referral-reward, fulfillment-delivery. */
  orders: ['orders', 'referrals', 'fulfillment'],
  /** emails, in-app and push notifications, announcement fan-out, security alerts. */
  notifications: ['notifications'],
  /** inventory, low-stock, review-aggregate and cache-invalidation. */
  catalog: ['products', 'reviews', 'platform'],
  /** shopper activity (tracking). */
  analytics: ['tracking'],
  /** audit, workflow-start and ops-alerts. */
  platform: ['audit', 'workflow-start', 'ops-alerts'],
  /** account deletion, announcement publishing and cart recovery workflow triggers. */
  lifecycle: ['users', 'announcements', 'cart'],
} as const satisfies Record<string, readonly ConsumerDomain[]>;

export type EventGroup = keyof typeof EVENT_GROUPS;

export const ALL_EVENT_GROUPS = Object.keys(EVENT_GROUPS) as EventGroup[];

/** The consumer domains the given groups run, in table order and without repeats. */
export function domainsForGroups(
  groups: readonly EventGroup[],
): ConsumerDomain[] {
  const wanted = new Set(groups);
  return ALL_EVENT_GROUPS.filter((group) => wanted.has(group)).flatMap(
    (group) => [...EVENT_GROUPS[group]] as ConsumerDomain[],
  );
}

/**
 * Parses `EVENTS_GROUPS`. Empty or unset means every group; an unknown name is a start-up error
 * (a typo must not silently start a process that consumes nothing).
 */
export function parseEventGroups(raw: string | undefined | null): EventGroup[] {
  const names = (raw ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  if (names.length === 0) return [...ALL_EVENT_GROUPS];
  const unknown = names.filter(
    (name) => !(ALL_EVENT_GROUPS as string[]).includes(name),
  );
  if (unknown.length > 0) {
    throw new Error(
      `Invalid EVENTS_GROUPS "${raw}": unknown group(s) ${unknown.join(', ')}. Expected a comma-separated list of: ${ALL_EVENT_GROUPS.join(', ')}.`,
    );
  }
  return [...new Set(names)] as EventGroup[];
}
