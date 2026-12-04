import { PaymentVerificationActivities } from '../activities/payment-verification.activities';

describe('PaymentVerificationActivities', () => {
  let confirmation: {
    verifyPendingForWorkflow: jest.Mock;
    flagChargeForReview: jest.Mock;
  };
  let activities: PaymentVerificationActivities;

  beforeEach(() => {
    confirmation = {
      verifyPendingForWorkflow: jest.fn().mockResolvedValue('pending'),
      flagChargeForReview: jest.fn().mockResolvedValue(true),
    };
    activities = new PaymentVerificationActivities(confirmation as never);
    jest
      .spyOn((activities as any).logger, 'error')
      .mockImplementation(() => undefined);
  });

  it('returns settled when the payment is no longer pending or the settle path resolved it', async () => {
    confirmation.verifyPendingForWorkflow.mockResolvedValue('settled');

    await expect(activities.verifyPendingPayment('pay_1', 1)).resolves.toBe(
      'settled',
    );
    expect(confirmation.flagChargeForReview).not.toHaveBeenCalled();
  });

  it('returns pending when the provider does not say paid or failed yet', async () => {
    await expect(activities.verifyPendingPayment('pay_1', 2)).resolves.toBe(
      'pending',
    );
    expect(confirmation.verifyPendingForWorkflow).toHaveBeenCalledWith('pay_1');
    expect(confirmation.flagChargeForReview).not.toHaveBeenCalled();
  });

  it('never settles a payment for a dead order: it flags it for review and ends the workflow', async () => {
    confirmation.verifyPendingForWorkflow.mockResolvedValue('needs_review');

    await expect(activities.verifyPendingPayment('pay_1', 3)).resolves.toBe(
      'settled',
    );
    expect(confirmation.flagChargeForReview).toHaveBeenCalledWith(
      'pay_1',
      expect.stringContaining('no longer pending'),
      3,
    );
  });

  it('lets a provider error through, so Temporal retries the activity', async () => {
    confirmation.verifyPendingForWorkflow.mockRejectedValue(
      new Error('paystack down'),
    );

    await expect(activities.verifyPendingPayment('pay_1')).rejects.toThrow(
      'paystack down',
    );
  });

  it('markChargeNeedsReview publishes the review event with the attempts and reason', async () => {
    await activities.markChargeNeedsReview('pay_1', 'unresolved', 4);

    expect(confirmation.flagChargeForReview).toHaveBeenCalledWith(
      'pay_1',
      'unresolved',
      4,
    );
  });

  it('markChargeNeedsReview is quiet when the payment was already resolved', async () => {
    confirmation.flagChargeForReview.mockResolvedValue(false);

    await expect(
      activities.markChargeNeedsReview('pay_1', 'unresolved', 4),
    ).resolves.toBeUndefined();
  });
});
