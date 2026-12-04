import { WorkflowFailedError } from '@temporalio/client';
import { WorkflowTestHarness } from '../../testing/workflow-test-harness.util';
import {
  REFUND_MAX_POLLS,
  REFUND_POLL_INTERVAL_MS,
} from '../refund-reconcile.constants';
import { refundReconcileWorkflow } from '../refund-reconcile.workflow';

jest.setTimeout(120_000);

const NAMES = ['checkAndSettleRefund', 'isRefundTerminal'];

describe('refundReconcileWorkflow', () => {
  const h = new WorkflowTestHarness();
  beforeAll(() => h.setup());
  afterAll(() => h.teardown());
  beforeEach(() => h.reset());

  const run = (
    refundId: string,
    impls: Record<string, (...args: any[]) => unknown>,
  ) =>
    h.withWorker(NAMES, impls, (taskQueue) =>
      h.env.client.workflow.execute(refundReconcileWorkflow, {
        args: [{ refundId }],
        workflowId: `refund:${refundId}`,
        taskQueue,
      }),
    );

  it('polls once per interval until the refund is terminal, then stops', async () => {
    let polls = 0;
    await run('r-1', { checkAndSettleRefund: () => ++polls >= 4 });

    const checks = h.callsOf('checkAndSettleRefund');
    expect(checks).toHaveLength(4);
    expect(checks.every((c) => c.args[0] === 'r-1')).toBe(true);
    for (let i = 1; i < checks.length; i++) {
      expect(checks[i].atMs - checks[i - 1].atMs).toBeGreaterThanOrEqual(
        REFUND_POLL_INTERVAL_MS,
      );
      expect(checks[i].atMs - checks[i - 1].atMs).toBeLessThan(
        REFUND_POLL_INTERVAL_MS + 60_000,
      );
    }
    expect(h.callsOf('isRefundTerminal')).toEqual([]);
  });

  it('a refund that is already terminal is settled by the first poll with no wait', async () => {
    await run('r-2', { checkAndSettleRefund: () => true });
    expect(h.names()).toEqual(['checkAndSettleRefund']);
  });

  it('after the poll limit it takes the needs-attention path exactly once', async () => {
    await run('r-3', { checkAndSettleRefund: () => false });

    const checks = h.callsOf('checkAndSettleRefund');
    expect(REFUND_MAX_POLLS).toBe(25);
    expect(checks).toHaveLength(REFUND_MAX_POLLS);
    const attention = h.callsOf('isRefundTerminal');
    expect(attention).toHaveLength(1);
    expect(attention[0].args).toEqual(['r-3']);
    // It comes after the last poll, with no further wait.
    expect(h.names().at(-1)).toBe('isRefundTerminal');
    expect(attention[0].atMs - checks[0].atMs).toBeGreaterThanOrEqual(
      (REFUND_MAX_POLLS - 1) * REFUND_POLL_INTERVAL_MS,
    );
    expect(attention[0].atMs - checks.at(-1)!.atMs).toBeLessThan(60_000);
    expect(h.callsOf('reportWorkflowFailure')).toEqual([]);
  });

  it('reports the failure and fails the workflow when the poll activity gives up', async () => {
    await expect(
      run('r-4', {
        checkAndSettleRefund: () => {
          throw new Error('paystack unreachable');
        },
      }),
    ).rejects.toBeInstanceOf(WorkflowFailedError);
    expect(h.callsOf('checkAndSettleRefund')).toHaveLength(3);
    const report = h.callsOf('reportWorkflowFailure');
    expect(report).toHaveLength(1);
    expect(report[0].args[0]).toMatchObject({
      workflowType: 'refundReconcileWorkflow',
      workflowId: 'refund:r-4',
      reason: 'paystack unreachable',
    });
  });
});
