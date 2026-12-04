import 'reflect-metadata';
import './instrument';

import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { createServer } from 'node:http';
import { Logger } from 'nestjs-pino';
import { EventsModule } from './events.module';
import { parseEventGroups } from './event-groups.constants';
import { currentProcessRole, portFor } from '../config/process-role.config';
import { buildWorkerHealth } from '../config/role-runtime.util';
import { RabbitMQService } from '../infrastructure/messaging/rabbitmq/rabbitmq.service';
import { MetricsService } from '../infrastructure/observability/metrics/metrics.service';
import { startMetricsServer } from '../infrastructure/observability/metrics/metrics-server.util';

/**
 * Entry point for the `events` role (RabbitMQ consumers + outbox relay), which boots
 * EventsModule for the groups in EVENTS_GROUPS. No HTTP application is created; a tiny health server reports liveness for the
 * container healthcheck and PM2.
 */
async function bootstrap() {
  const role = currentProcessRole();
  if (role === 'api') {
    throw new Error('events.ts cannot run the api role; use main.ts');
  }

  // Empty or unset EVENTS_GROUPS runs every consumer group; an unknown name stops the start-up.
  const groups = parseEventGroups(process.env.EVENTS_GROUPS);

  const app = await NestFactory.createApplicationContext(
    EventsModule.forGroups(groups),
    { bufferLogs: true },
  );
  app.useLogger(app.get(Logger));
  const logger = app.get(Logger);
  const config = app.get(ConfigService);

  const startedAt = new Date();
  const brokerRequired =
    config.get<string>('RABBITMQ_ENABLED', 'true') !== 'false';
  const rabbit = app.get(RabbitMQService, { strict: false });
  const healthPort = portFor('health', role) ?? 3002;

  const server = createServer((req, res) => {
    if (req.url !== '/health' && req.url !== '/') {
      res.writeHead(404).end();
      return;
    }
    const health = buildWorkerHealth({
      role,
      uptimeSeconds: Math.round(process.uptime()),
      brokerRequired: brokerRequired,
      brokerAvailable: rabbit?.isAvailable() ?? false,
      startedAt,
    });
    res.writeHead(health.status === 'ok' ? 200 : 503, {
      'Content-Type': 'application/json',
    });
    res.end(JSON.stringify(health));
  });
  server.listen(healthPort, '0.0.0.0');
  const metricsServer = startMetricsServer(app.get(MetricsService));

  app.enableShutdownHooks();
  const shutdown = () => {
    server.close();
    metricsServer?.close();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  logger.log(
    `Role "${role}" started with groups ${groups.join(', ')} (health on :${healthPort}).`,
  );
  // Tells PM2 (wait_ready) that this process is up.
  process.send?.('ready');
}

bootstrap().catch((error) => {
  console.error('Failed to start process', error);
  process.exit(1);
});
