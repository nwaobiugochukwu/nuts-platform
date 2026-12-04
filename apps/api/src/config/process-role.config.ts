/**
 * The name of the program this process is.
 *
 * The same build runs in several independent processes so that a crash, leak or slow batch job in
 * one cannot stop the others:
 *
 *   all        everything in one process (the default, and what local dev uses)
 *   api        HTTP and SSE only; no queue consumers
 *   events     RabbitMQ consumers and the outbox relay; no HTTP
 *   workflows  Temporal workflows, activities and Temporal Schedules (every cron job) only;
 *              no HTTP, no consumers
 *
 * What a process runs is decided by composition, never by a check at run time: each program boots
 * its own root module (AppModule, EventsModule, WorkflowsModule, or AllModule for `all`) and only
 * loads what it runs. The role name is used for ports, the heartbeat, logs, metrics labels and
 * health responses, and by the entry points to pick the root module.
 */
export const PROCESS_ROLES = ['all', 'api', 'events', 'workflows'] as const;
export type ProcessRole = (typeof PROCESS_ROLES)[number];

export function parseProcessRole(raw: string | undefined | null): ProcessRole {
  const value = (raw ?? '').trim().toLowerCase();
  if (!value) return 'all';
  if ((PROCESS_ROLES as readonly string[]).includes(value)) {
    return value as ProcessRole;
  }
  throw new Error(
    `Invalid PROCESS_ROLE "${raw}". Expected one of: ${PROCESS_ROLES.join(', ')}.`,
  );
}

export function currentProcessRole(
  env: NodeJS.ProcessEnv = process.env,
): ProcessRole {
  return parseProcessRole(env.PROCESS_ROLE);
}

/** The programs that can listen on a health or metrics port. */
export type PortProgram = ProcessRole;
export type PortKind = 'health' | 'metrics';

/** Health ports for programs that have no HTTP API of their own. */
const DEFAULT_HEALTH_PORTS: Partial<Record<PortProgram, number>> = {
  events: 3002,
  workflows: 3004,
};

/** Metrics ports used in local development only; staging turns metrics on explicitly. */
const DEV_METRICS_PORTS: Record<PortProgram, number> = {
  all: 9464,
  api: 9464,
  events: 9465,
  workflows: 9467,
};

function parsePort(name: string, raw: string | undefined): number | null {
  const value = raw?.trim();
  if (!value) return null;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `${name} must be a port number between 1 and 65535 (got "${raw}").`,
    );
  }
  return port;
}

/**
 * The port a program uses for its health or metrics endpoint.
 *
 * Lookup order: `{PROGRAM}_{KIND}_PORT` (for example `EVENTS_HEALTH_PORT`, which
 * lets one local env file serve every program), then `{KIND}_PORT` (the form a
 * single deployed service uses), then a default. Health has defaults for
 * events and workflows; metrics has a default only when
 * NODE_ENV=development, so staging exposes nothing until you set a port.
 * Returns null when there is nothing to listen on.
 */
export function portFor(
  kind: PortKind,
  program: PortProgram,
  env: NodeJS.ProcessEnv = process.env,
): number | null {
  const names = [program, ...(program === 'all' ? (['api'] as const) : [])].map(
    (name) =>
      `${name.toUpperCase().replace(/-/g, '_')}_${kind.toUpperCase()}_PORT`,
  );
  for (const name of [...names, `${kind.toUpperCase()}_PORT`]) {
    const port = parsePort(name, env[name]);
    if (port !== null) return port;
  }
  if (kind === 'health') return DEFAULT_HEALTH_PORTS[program] ?? null;
  return env.NODE_ENV === 'development' ? DEV_METRICS_PORTS[program] : null;
}
