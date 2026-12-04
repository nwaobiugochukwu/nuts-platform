import { WorkflowFailedError } from '@temporalio/client';
import { WorkflowTestHarness } from '../../testing/workflow-test-harness.util';
import {
  PAYMENT_VERIFICATION_INTERVALS_MS as INTERVALS,
  PAYMENT_VERIFICATION_MAX_ATTEMPTS as MAX,
} from '../payment-verification.constants';
import {
  paymentSettledSignal,
  paymentVerificationWorkflow,
} from '../payment-verification.workflow';

jest.setTimeout(120_000);

const NAMES = ['verifyPendingPayment', 'markChargeNeedsReview'];
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

describe('paymentVerificationWorkflow', () => {
  const h = new WorkflowTestHarness();
  beforeAll(() => h.setup());
  afterAll(() => h.teardown());
  beforeEach(() => h.reset());

  const run = (taskQueue: string, id: string) =>
    h.env.client.workflow.execute(paymentVerificationWorkflow, {
      args: [{ paymentId: id }],
      workflowId: `payment-verification:${id}`,
      taskQueue,
    });

  it('has the documented widening timeline', () => {
    expect(INTERVALS).toEqual([15 * MIN, HOUR, 6 * HOUR, 24 * HOUR]);
    expect(MAX).toBe(4);
  });

  it('verifies for the first time after the first interval, and stops once settled', async () => {
    let startedAt = 0;
    await h.withWorker(
      NAMES,
      { verifyPendingPayment: () => 'settled' },
      async (taskQueue) => {
        startedAt = await h.env.currentTimeMs();
        await run(taskQueue, 'p-1');
      },
    );
    expect(h.names()).toEqual(['verifyPendingPayment']);
    expect(h.calls[0].args).toEqual(['p-1', 1]);
    expect(h.calls[0].atMs - startedAt).toBeGreaterThanOrEqual(INTERVALS[0]);
    expect(h.calls[0].atMs - startedAt).toBeLessThan(INTERVALS[0] + MIN);
  });

  it('ends at once on paymentSettled, with no activity call', async () => {
    await h.withWorker(
      NAMES,
      { verifyPendingPayment: () => 'pending' },
      async (taskQueue) => {
        const handle = await h.env.client.workflow.start(
          paymentVerificationWorkflow,
          {
            args: [{ paymentId: 'p-2' }],
            workflowId: 'payment-verification:p-2',
            taskQueue,
          },
        );
        await h.env.sleep(5 * MIN);
        await handle.signal(paymentSettledSignal);
        await handle.result();
        await h.env.sleep(2 * 24 * HOUR);
      },
    );
    expect(h.calls).toEqual([]);
  });

  it('retries a pending payment at the widening intervals, then flags it exactly once', async () => {
    let startedAt = 0;
    await h.withWorker(
      NAMES,
      { verifyPendingPayment: () => 'pending' },
      async (taskQueue) => {
        startedAt = await h.env.currentTimeMs();
        await run(taskQueue, 'p-3');
      },
    );
    const verifies = h.callsOf('verifyPendingPayment');
    expect(verifies).toHaveLength(MAX);
    expect(verifies.map((c) => c.args)).toEqual([
      ['p-3', 1],
      ['p-3', 2],
      ['p-3', 3],
      ['p-3', 4],
    ]);
    let elapsed = 0;
    verifies.forEach((call, i) => {
      elapsed += INTERVALS[i];
      expect(call.atMs - startedAt).toBeGreaterThanOrEqual(elapsed);
      expect(call.atMs - startedAt).toBeLessThan(elapsed + 5 * MIN);
    });
    const flagged = h.callsOf('markChargeNeedsReview');
    expect(flagged).toHaveLength(1);
    expect(flagged[0].args[0]).toBe('p-3');
    expect(flagged[0].args[2]).toBe(MAX);
    expect(typeof flagged[0].args[1]).toBe('string');
    expect(h.names().at(-1)).toBe('markChargeNeedsReview');
  });

  it('does not flag a payment that settles on the last attempt', async () => {
    let n = 0;
    await h.withWorker(
      NAMES,
      { verifyPendingPayment: () => (++n === MAX ? 'settled' : 'pending') },
      async (taskQueue) => {
        await run(taskQueue, 'p-4');
      },
    );
    expect(h.callsOf('verifyPendingPayment')).toHaveLength(MAX);
    expect(h.callsOf('markChargeNeedsReview')).toEqual([]);
  });

  it('counts a verify that keeps failing as pending and carries on', async () => {
    await h.withWorker(
      NAMES,
      {
        verifyPendingPayment: () => {
          throw new Error('paystack down');
        },
      },
      async (taskQueue) => {
        await run(taskQueue, 'p-5');
      },
    );
    expect(h.callsOf('markChargeNeedsReview')).toHaveLength(1);
    expect(h.callsOf('reportWorkflowFailure')).toEqual([]);
  });

  it('reports the failure and fails the workflow when the review activity gives up', async () => {
    await h.withWorker(
      NAMES,
      {
        verifyPendingPayment: () => 'pending',
        markChargeNeedsReview: () => {
          throw new Error('outbox down');
        },
      },
      async (taskQueue) => {
        await expect(run(taskQueue, 'p-6')).rejects.toBeInstanceOf(
          WorkflowFailedError,
        );
      },
    );
    expect(h.callsOf('markChargeNeedsReview')).toHaveLength(3);
    const report = h.callsOf('reportWorkflowFailure');
    expect(report).toHaveLength(1);
    expect(report[0].args[0]).toMatchObject({
      workflowType: 'paymentVerificationWorkflow',
      workflowId: 'payment-verification:p-6',
      reason: 'outbox down',
    });
  });
});
