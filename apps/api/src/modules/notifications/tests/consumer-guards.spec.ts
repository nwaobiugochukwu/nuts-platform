import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { OpsAlertsConsumer } from '../consumers/ops-alerts.consumer';
import { SecurityAlertsConsumer } from '../consumers/security-alerts.consumer';
import { UserEmailsConsumer } from '../consumers/user-emails.consumer';

/**
 * Messages that can never succeed (a required field missing, a type nobody handles) must fail
 * permanently, so they go to the dead-letter queue at once instead of being retried for hours.
 * These checks sit before any database or broker call, so no dependencies are needed.
 */
describe('permanent-failure guards in the notification consumers', () => {
  const bare = <T extends object>(type: new (...args: never[]) => T) =>
    Object.create(type.prototype) as Record<
      string,
      (...args: unknown[]) => unknown
    >;

  describe('ops alerts', () => {
    const ops = bare(OpsAlertsConsumer);

    it.each([
      ['dlq.message_dead_lettered', 'no queue'],
      ['outbox.event_dead', 'no type'],
      ['workflow.failed', 'no type'],
    ])('refuses %s without the field that names it', (type, message) => {
      expect(() => ops.describe(type, {})).toThrow(PermanentConsumerError);
      expect(() => ops.describe(type, {})).toThrow(new RegExp(message));
    });

    it('refuses an event type it has no alert for', () => {
      expect(() => ops.describe('order.shipped', {})).toThrow(
        /No handler for order.shipped/,
      );
    });

    it('describes a workflow failure with its type, id and queue', () => {
      const alert = ops.describe('workflow.failed', {
        workflowType: 'refundReconcileWorkflow',
        workflowId: 'refund-1',
        taskQueue: 'payments',
        reason: 'gave up',
      }) as { key: string; message: string };

      expect(alert.key).toBe('refundReconcileWorkflow');
      expect(alert.message).toContain('refund-1');
      expect(alert.message).toContain('payments');
    });
  });

  it('security alerts refuse an event type they do not handle', async () => {
    const security = bare(SecurityAlertsConsumer);
    await expect(security.dispatch('order.shipped', 'e-1', {})).rejects.toThrow(
      PermanentConsumerError,
    );
  });

  it('user emails refuse an event type they do not handle', async () => {
    const emails = bare(UserEmailsConsumer);
    await expect(
      emails.dispatch('order.shipped', 'e-1', { email: 'ada@adastores.ng' }),
    ).rejects.toThrow(/No handler for order.shipped/);
  });
});
