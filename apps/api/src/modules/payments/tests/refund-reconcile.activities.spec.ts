import { RefundReconcileActivities } from '../activities/refund-reconcile.activities';

describe('RefundReconcileActivities', () => {
  let refunds: {
    reconcileOneForWorkflow: jest.Mock;
    markNeedsAttention: jest.Mock;
  };
  let activities: RefundReconcileActivities;

  beforeEach(() => {
    refunds = {
      reconcileOneForWorkflow: jest.fn().mockResolvedValue(false),
      markNeedsAttention: jest.fn().mockResolvedValue(true),
    };
    activities = new RefundReconcileActivities(refunds as never);
    jest
      .spyOn((activities as any).logger, 'error')
      .mockImplementation(() => undefined);
  });

  it('checks one refund and reports whether it reached a terminal state', async () => {
    await expect(activities.checkAndSettleRefund('refund_1')).resolves.toBe(
      false,
    );
    expect(refunds.reconcileOneForWorkflow).toHaveBeenCalledWith('refund_1');
  });

  it('at the poll limit, moves the refund to NEEDS_ATTENTION (and so publishes payment.reconciliation_needed) instead of only logging', async () => {
    await expect(activities.isRefundTerminal('refund_1')).resolves.toBe(true);

    expect(refunds.markNeedsAttention).toHaveBeenCalledWith('refund_1');
  });

  it('still ends the workflow when the refund had already settled or failed', async () => {
    refunds.markNeedsAttention.mockResolvedValue(false);

    await expect(activities.isRefundTerminal('refund_1')).resolves.toBe(true);
  });

  it('lets a failure through, so Temporal retries the activity instead of ending the workflow quietly', async () => {
    refunds.markNeedsAttention.mockRejectedValue(new Error('db down'));

    await expect(activities.isRefundTerminal('refund_1')).rejects.toThrow(
      'db down',
    );
  });
});
