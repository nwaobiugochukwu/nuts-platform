import { WorkflowFailedError } from '@temporalio/client';
import { WorkflowTestHarness } from '../../testing/workflow-test-harness.util';
import {
  orderPaidSignal,
  orderPaymentExpiryWorkflow,
} from '../order-payment-expiry.workflow';

jest.setTimeout(120_000);

const TIMEOUT_MS = 15 * 60 * 1000;
const NAMES = ['cancelExpiredOrder'];

describe('orderPaymentExpiryWorkflow', () => {
  const h = new WorkflowTestHarness();
  beforeAll(() => h.setup());
  afterAll(() => h.teardown());
  beforeEach(() => h.reset());

  it('cancels the order with its id once the payment window has passed', async () => {
    let startedAt = 0;
    await h.withWorker(NAMES, {}, async (taskQueue) => {
      startedAt = await h.env.currentTimeMs();
      await h.env.client.workflow.execute(orderPaymentExpiryWorkflow, {
        args: [{ orderId: 'o-1', timeoutMs: TIMEOUT_MS }],
        workflowId: 'order-payment:o-1',
        taskQueue,
      });
    });
    expect(h.names()).toEqual(['cancelExpiredOrder']);
    expect(h.calls[0].args).toEqual(['o-1']);
    expect(h.calls[0].atMs - startedAt).toBeGreaterThanOrEqual(TIMEOUT_MS);
    expect(h.calls[0].atMs - startedAt).toBeLessThan(TIMEOUT_MS + 60_000);
  });

  it('does not cancel when orderPaid arrives before the deadline', async () => {
    await h.withWorker(NAMES, {}, async (taskQueue) => {
      const handle = await h.env.client.workflow.start(
        orderPaymentExpiryWorkflow,
        {
          args: [{ orderId: 'o-2', timeoutMs: TIMEOUT_MS }],
          workflowId: 'order-payment:o-2',
          taskQueue,
        },
      );
      await h.env.sleep(5 * 60 * 1000); // still inside the window
      await handle.signal(orderPaidSignal);
      await handle.result();
      // Let the clock run well past the old deadline: nothing may fire.
      await h.env.sleep(2 * TIMEOUT_MS);
    });
    expect(h.calls).toEqual([]);
  });

  it('signal-with-start race: a paid signal that arrives with the start prevents the cancel', async () => {
    await h.withWorker(NAMES, {}, async (taskQueue) => {
      const handle = await h.env.client.workflow.signalWithStart(
        orderPaymentExpiryWorkflow,
        {
          args: [{ orderId: 'o-3', timeoutMs: TIMEOUT_MS }],
          workflowId: 'order-payment:o-3',
          taskQueue,
          signal: orderPaidSignal,
        },
      );
      await handle.result();
      await h.env.sleep(2 * TIMEOUT_MS);
    });
    expect(h.calls).toEqual([]);
  });

  it('reports the failure and still fails the workflow when the cancel activity gives up', async () => {
    await h.withWorker(
      NAMES,
      {
        cancelExpiredOrder: () => {
          throw new Error('db down');
        },
      },
      async (taskQueue) => {
        await expect(
          h.env.client.workflow.execute(orderPaymentExpiryWorkflow, {
            args: [{ orderId: 'o-4', timeoutMs: 1000 }],
            workflowId: 'order-payment:o-4',
            taskQueue,
          }),
        ).rejects.toBeInstanceOf(WorkflowFailedError);
      },
    );
    expect(h.callsOf('cancelExpiredOrder')).toHaveLength(3); // maximumAttempts
    const report = h.callsOf('reportWorkflowFailure');
    expect(report).toHaveLength(1);
    expect(report[0].args[0]).toMatchObject({
      workflowType: 'orderPaymentExpiryWorkflow',
      workflowId: 'order-payment:o-4',
      reason: 'db down',
    });
  });

  it('the original error survives a failing report', async () => {
    await h.withWorker(
      NAMES,
      {
        cancelExpiredOrder: () => {
          throw new Error('db down');
        },
        reportWorkflowFailure: () => {
          throw new Error('outbox down');
        },
      },
      async (taskQueue) => {
        const error = await h.env.client.workflow
          .execute(orderPaymentExpiryWorkflow, {
            args: [{ orderId: 'o-5', timeoutMs: 1000 }],
            workflowId: 'order-payment:o-5',
            taskQueue,
          })
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(WorkflowFailedError);
        expect(JSON.stringify((error as Error).cause)).toContain('db down');
        expect(JSON.stringify((error as Error).cause)).not.toContain(
          'outbox down',
        );
      },
    );
    expect(h.callsOf('reportWorkflowFailure')).toHaveLength(3);
  });
});
