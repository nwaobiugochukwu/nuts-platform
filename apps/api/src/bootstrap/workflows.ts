import 'reflect-metadata';
import './instrument';

import { NestFactory } from '@nestjs/core';
import { createServer } from 'node:http';
import { Logger } from 'nestjs-pino';
import {
  NativeConnection,
  Runtime,
  Worker,
  bundleWorkflowCode,
} from '@temporalio/worker';
import { portFor } from '../config/process-role.config';
import { PaymentVerificationActivities } from '@api/modules/payments/activities/payment-verification.activities';
import { buildActivities } from './utils/build-activities.util';
import { SampleActivities } from '@api/infrastructure/workflows/activities/sample.activities';
import { OrderPaymentExpiryActivities } from '@api/modules/orders/activities/order-payment-expiry.activities';
import { RefundReconcileActivities } from '@api/modules/payments/activities/refund-reconcile.activities';
import { AnnouncementPublishActivities } from '@api/modules/announcements/activities/announcement-publish.activities';
import { CartRecoveryActivities } from '@api/modules/cart/activities/cart-recovery.activities';
import { AccountDeletionActivities } from '@api/modules/users/activities/account-deletion.activities';
import { WorkflowFailureActivities } from './activities/workflow-failure.activities';
import { ScheduledJobActivities } from './activities/scheduled-job.activities';
import { syncSchedules } from './utils/schedule-registration.util';
import { WorkflowClientService } from '../infrastructure/workflows/workflow-client.service';
import { SCHEDULED_JOBS } from '../infrastructure/workflows/workflows/scheduled-jobs.constants';
import {
  queuesToPoll,
  readWorkflowConfig,
} from '../infrastructure/workflows/workflow.config';
import { WorkflowsModule } from './workflows.module';

/**
 * Entry point for the `workflows` role: runs Temporal workflows and
 * activities. It needs a glibc base image (the Temporal native core has no
 * musl build), so it ships as its own image target; see docs/operations.
 */
async function bootstrap() {
  process.env.LOG_PROGRAM = 'workflows';
  const config = readWorkflowConfig();

  // The Temporal SDK exposes its own Prometheus endpoint; TEMPORAL_METRICS_PORT
  // keeps its established name and overrides the per-program default.
  const metricsPort =
    Number(process.env.TEMPORAL_METRICS_PORT) ||
    portFor('metrics', 'workflows');
  if (metricsPort && Number.isInteger(metricsPort) && metricsPort > 0) {
    Runtime.install({
      telemetryOptions: {
        metrics: { prometheus: { bindAddress: `0.0.0.0:${metricsPort}` } },
      },
    });
  }

  const app = await NestFactory.createApplicationContext(WorkflowsModule, {
    bufferLogs: true,
  });
  app.useLogger(app.get(Logger));
  const logger = app.get(Logger);

  const connection = await NativeConnection.connect({
    address: config.address,
    tls: config.tls ? {} : undefined,
    apiKey: config.apiKey,
  });

  // Bundle workflow code once and share it between the task-queue workers.
  const workflowBundle = await bundleWorkflowCode({
    workflowsPath: require.resolve('../infrastructure/workflows/workflows'),
  });
  const activities = buildActivities(
    app.get(SampleActivities),
    app.get(OrderPaymentExpiryActivities),
    app.get(RefundReconcileActivities),
    app.get(AnnouncementPublishActivities),
    app.get(CartRecoveryActivities),
    app.get(AccountDeletionActivities),
    app.get(WorkflowFailureActivities),
    app.get(PaymentVerificationActivities),
    app.get(ScheduledJobActivities),
  );

  const queues = queuesToPoll();
  const workers = await Promise.all(
    queues.map((taskQueue) =>
      Worker.create({
        connection,
        namespace: config.namespace,
        taskQueue,
        workflowBundle,
        activities,
      }),
    ),
  );

  // Create or update every Temporal Schedule from SCHEDULED_JOBS and remove stale ones. It runs on
  // every worker start and is idempotent, so replicas starting together converge on the same state.
  const scheduleResult = await syncSchedules(
    await app.get(WorkflowClientService).scheduleClient(),
    SCHEDULED_JOBS,
  );
  logger.log(
    `Temporal schedules synced: ${scheduleResult.created.length} created, ${scheduleResult.updated.length} updated, ${scheduleResult.deleted.length} deleted.`,
  );

  const running = Promise.all(workers.map((worker) => worker.run()));
  const startedAt = new Date();
  const healthPort = portFor('health', 'workflows') ?? 3004;
  const server = createServer((req, res) => {
    if (req.url !== '/health' && req.url !== '/') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        status: 'ok',
        role: 'workflows',
        namespace: config.namespace,
        taskQueues: queues,
        startedAt: startedAt.toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
      }),
    );
  });
  server.listen(healthPort, '0.0.0.0');

  // Stop polling, let in-flight activities finish, then exit.
  const shutdown = () => {
    server.close();
    for (const worker of workers) worker.shutdown();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  logger.log(
    `Workflows process polling ${queues.join(', ')} in namespace ${config.namespace} (health on :${healthPort}).`,
  );
  process.send?.('ready');

  await running;
  await connection.close();
  await app.close();
}

bootstrap().catch((error) => {
  console.error('Failed to start workflows process', error);
  process.exit(1);
});
