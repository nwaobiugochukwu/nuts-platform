import { WorkflowFailedError } from '@temporalio/client';
import { WorkflowTestHarness } from '../../testing/workflow-test-harness.util';
import {
  cartActivitySignal,
  cartClosedSignal,
  cartRecoveryWorkflow,
} from '../cart-recovery.workflow';

jest.setTimeout(120_000);

const MIN = 60 * 1000;
const DELAY = 60 * MIN;
const NAMES = ['isCartAbandoned', 'sendAbandonedCartReminder'];

describe('cartRecoveryWorkflow', () => {
  const h = new WorkflowTestHarness();
  beforeAll(() => h.setup());
  afterAll(() => h.teardown());
  beforeEach(() => h.reset());

  const input = (cartId: string) => ({
    args: [{ cartId, userId: 'u-1', reminderDelayMs: DELAY }] as const,
    workflowId: `cart-recovery:${cartId}`,
  });

  it('sends the reminder only after the quiet period, once the cart is still abandoned', async () => {
    let startedAt = 0;
    await h.withWorker(
      NAMES,
      { isCartAbandoned: () => true },
      async (taskQueue) => {
        startedAt = await h.env.currentTimeMs();
        await h.env.client.workflow.execute(cartRecoveryWorkflow, {
          ...input('c-1'),
          taskQueue,
        });
      },
    );
    expect(h.names()).toEqual(['isCartAbandoned', 'sendAbandonedCartReminder']);
    expect(h.calls[0].args).toEqual(['c-1']);
    expect(h.calls[1].args).toEqual(['c-1', 'u-1']);
    expect(h.calls[0].atMs - startedAt).toBeGreaterThanOrEqual(DELAY);
    expect(h.calls[0].atMs - startedAt).toBeLessThan(DELAY + MIN);
  });

  it('each cartActivity signal resets the timer', async () => {
    let startedAt = 0;
    await h.withWorker(
      NAMES,
      { isCartAbandoned: () => true },
      async (taskQueue) => {
        startedAt = await h.env.currentTimeMs();
        const handle = await h.env.client.workflow.start(cartRecoveryWorkflow, {
          ...input('c-2'),
          taskQueue,
        });
        await h.env.sleep(40 * MIN);
        await handle.signal(cartActivitySignal, {
          updatedAtMs: await h.env.currentTimeMs(),
        });
        await h.env.sleep(40 * MIN); // 80 min since start: the original deadline has passed
        expect(h.calls).toEqual([]);
        await handle.signal(cartActivitySignal, {
          updatedAtMs: await h.env.currentTimeMs(),
        });
        await handle.result();
      },
    );
    // Last activity was at +80 min, so the reminder is due at +140 min, not +60.
    const check = h.callsOf('isCartAbandoned')[0];
    expect(check.atMs - startedAt).toBeGreaterThanOrEqual(80 * MIN + DELAY);
    expect(check.atMs - startedAt).toBeLessThan(80 * MIN + DELAY + 2 * MIN);
    expect(h.callsOf('sendAbandonedCartReminder')).toHaveLength(1);
  });

  it('cartClosed ends the workflow without a reminder', async () => {
    await h.withWorker(
      NAMES,
      { isCartAbandoned: () => true },
      async (taskQueue) => {
        const handle = await h.env.client.workflow.start(cartRecoveryWorkflow, {
          ...input('c-3'),
          taskQueue,
        });
        await h.env.sleep(10 * MIN);
        await handle.signal(cartClosedSignal);
        await handle.result();
        await h.env.sleep(3 * DELAY);
      },
    );
    expect(h.calls).toEqual([]);
  });

  it('sends no reminder when the cart is no longer abandoned', async () => {
    await h.withWorker(NAMES, { isCartAbandoned: () => false }, (taskQueue) =>
      h.env.client.workflow.execute(cartRecoveryWorkflow, {
        ...input('c-4'),
        taskQueue,
      }),
    );
    expect(h.names()).toEqual(['isCartAbandoned']);
  });

  it('reports the failure and fails the workflow when the reminder activity gives up', async () => {
    await h.withWorker(
      NAMES,
      {
        isCartAbandoned: () => true,
        sendAbandonedCartReminder: () => {
          throw new Error('mail queue down');
        },
      },
      async (taskQueue) => {
        await expect(
          h.env.client.workflow.execute(cartRecoveryWorkflow, {
            ...input('c-5'),
            taskQueue,
          }),
        ).rejects.toBeInstanceOf(WorkflowFailedError);
      },
    );
    expect(h.callsOf('sendAbandonedCartReminder')).toHaveLength(3);
    const report = h.callsOf('reportWorkflowFailure');
    expect(report).toHaveLength(1);
    expect(report[0].args[0]).toMatchObject({
      workflowType: 'cartRecoveryWorkflow',
      workflowId: 'cart-recovery:c-5',
      reason: 'mail queue down',
    });
  });
});
