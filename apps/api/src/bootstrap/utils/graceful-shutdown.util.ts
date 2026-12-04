import type { INestApplication } from '@nestjs/common';
import type { Server } from 'http';

/** Longest the HTTP server waits for in-flight requests before the app is closed anyway. */
export const HTTP_DRAIN_TIMEOUT_MS = 20_000;

/**
 * Stops accepting connections and resolves once in-flight requests have finished (or the timeout
 * passes). Idle keep-alive sockets are closed at once so they cannot hold the drain open.
 */
export function drainHttpServer(
  server: Server,
  timeoutMs = HTTP_DRAIN_TIMEOUT_MS,
): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      server.closeAllConnections?.();
      resolve();
    }, timeoutMs);
    timer.unref();
    server.close(() => {
      clearTimeout(timer);
      resolve();
    });
    server.closeIdleConnections?.();
  });
}

/**
 * Orders shutdown for the HTTP process: first stop taking requests and let running ones finish,
 * and only then close the app, which disconnects the database, cache and broker. Nest's own
 * shutdown hooks run module destroy hooks before the HTTP server stops, so a request still being
 * served would find its database connection already closed.
 */
export function registerGracefulShutdown(
  app: INestApplication,
  signals: NodeJS.Signals[] = ['SIGTERM', 'SIGINT'],
): void {
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await drainHttpServer(app.getHttpServer() as Server);
      await app.close();
      process.exit(0);
    } catch (error) {
      console.error(`Shutdown after ${signal} failed`, error);
      process.exit(1);
    }
  };
  for (const signal of signals) {
    process.once(signal, () => void shutdown(signal));
  }
}
