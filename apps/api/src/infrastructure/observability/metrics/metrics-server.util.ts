import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { Logger } from '@nestjs/common';
import {
  currentProcessRole,
  portFor,
} from '../../../config/process-role.config';
import type { MetricsService } from './metrics.service';

/** Constant-time comparison so the token cannot be guessed byte by byte. */
export function tokenMatches(
  header: string | undefined,
  token: string,
): boolean {
  const expected = Buffer.from(`Bearer ${token}`);
  const actual = Buffer.from(header ?? '');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * Scrapes must authenticate in every environment except development. Anything else, including
 * a missing NODE_ENV, counts as not development, so forgetting the setting fails closed.
 */
export function metricsTokenRequired(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return (env.NODE_ENV ?? '').trim().toLowerCase() !== 'development';
}

type MetricsSource = Pick<MetricsService, 'render' | 'contentType'>;

/**
 * The request handler for the metrics port.
 *
 *  - With METRICS_TOKEN set, a scrape must send `Authorization: Bearer <token>` (401 otherwise).
 *  - Without it, development serves metrics openly; every other environment answers 503 and
 *    serves nothing, rather than publishing metrics to anyone who can reach the port.
 */
export function createMetricsHandler(
  metrics: MetricsSource,
  env: NodeJS.ProcessEnv = process.env,
): (req: IncomingMessage, res: ServerResponse) => void {
  const token = env.METRICS_TOKEN?.trim();
  const tokenRequired = metricsTokenRequired(env);

  return (req, res) => {
    if (req.url !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    if (token) {
      if (!tokenMatches(req.headers.authorization, token)) {
        res.writeHead(401).end();
        return;
      }
    } else if (tokenRequired) {
      res.writeHead(503).end();
      return;
    }
    metrics
      .render()
      .then((body) => {
        res.writeHead(200, { 'Content-Type': metrics.contentType });
        res.end(body);
      })
      .catch(() => {
        res.writeHead(500).end();
      });
  };
}

/**
 * Serves Prometheus metrics on a separate, internal port so they are never
 * reachable through the public reverse proxy. Disabled unless a metrics
 * port is configured (see `portFor`; on by default only in development). Outside
 * development a METRICS_TOKEN is required (see `createMetricsHandler`).
 */
export function startMetricsServer(
  metrics: MetricsService,
  env: NodeJS.ProcessEnv = process.env,
): Server | null {
  const port = portFor('metrics', currentProcessRole(env), env);
  if (port === null) return null;

  if (metricsTokenRequired(env) && !env.METRICS_TOKEN?.trim()) {
    new Logger('MetricsServer').error(
      `A metrics port (${port}) is configured but METRICS_TOKEN is not set. ` +
        'Outside development /metrics answers 503 until a token is configured.',
    );
  }

  const server = createServer(createMetricsHandler(metrics, env));
  server.listen(port, '0.0.0.0');
  return server;
}
