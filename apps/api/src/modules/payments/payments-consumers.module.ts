import { Module } from '@nestjs/common';
import { PaymentsModule } from './payments.module';
import { PaymentWebhookConsumer } from './consumers/payment-webhook.consumer';
import { OrderConfirmationEmailConsumer } from './consumers/order-confirmation-email.consumer';
import { RefundEventsConsumer } from './consumers/refund-events.consumer';
import { RefundReconcileTriggerConsumer } from './consumers/refund-reconcile-trigger.consumer';
import { PaymentVerificationTriggerConsumer } from './consumers/payment-verification-trigger.consumer';

/**
 * Consumer wiring for the events program (group `payments`): this domain's queue consumers, and nothing else.
 * Feature modules never provide consumers, so the api process does not load them
 * (see bootstrap/events.module.ts).
 */
@Module({
  imports: [PaymentsModule],
  providers: [
    PaymentWebhookConsumer,
    OrderConfirmationEmailConsumer,
    RefundEventsConsumer,
    RefundReconcileTriggerConsumer,
    PaymentVerificationTriggerConsumer,
  ],
})
export class PaymentsConsumersModule {}
