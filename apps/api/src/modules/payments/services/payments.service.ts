import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Inject,
  Optional,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';

import {} from '@api/modules/cart/services/cart.service';
import { CacheService } from '@api/infrastructure/cache/cache.service';
import { EmailService } from '@api/infrastructure/mail/email.service';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '@api/infrastructure/cache/redis.constants';
import { PaystackClientService } from './paystack-client.service';
import { PaymentConfirmationService } from './payment-confirmation.service';
import { PaymentInitializationService } from './payment-initialization.service';
import { PaymentRefundsService } from './payment-refunds.service';
import { WebhookInboxService } from './webhook-inbox.service';
import { toPaymentResponse } from '../utils/payment-response.util';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { UsersService } from '@api/modules/users/services/users.service';
import {} from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';

import {} from '@api/modules/orders/constants/order-status.constants';

import type {} from '@api/infrastructure/messaging/events/event-payloads.types';

import {} from '@api/common/constants/commission.constants';
import {} from '@api/modules/discounts/utils/discount-funding.util';

import { PAYSTACK_SUCCESS_STATUS } from '@api/common/constants/payment.constants';

import {
  InitializePaymentResponseDto,
  PaymentResponseDto,
} from '../dto/payment-response.dto';

import type { PaystackWebhookEvent } from '../types/paystack.types';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly config: ConfigService,
    private readonly emailService: EmailService,
    private readonly paystack: PaystackClientService,
    private readonly transactions: TransactionRunnerService,
    private readonly webhookInbox: WebhookInboxService,
    private readonly refunds: PaymentRefundsService,
    private readonly confirmation: PaymentConfirmationService,
    private readonly initialization: PaymentInitializationService,
    @Optional() private readonly cacheService?: CacheService,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis,
  ) {}

  // ---------------------------------------------------------------------------
  // INITIALIZE PAYMENT (see PaymentInitializationService)
  // ---------------------------------------------------------------------------

  initializeForOrder(
    userId: string,
    orderId: string,
  ): Promise<InitializePaymentResponseDto> {
    return this.initialization.initializeForOrder(userId, orderId);
  }

  // ---------------------------------------------------------------------------
  // CALLBACK / VERIFICATION
  // ---------------------------------------------------------------------------

  async verifyByReference(reference: string): Promise<PaymentResponseDto> {
    this.paystack.assertConfigured();

    const normalized = reference.trim();

    if (!normalized) {
      throw new BadRequestException('Payment reference is required.');
    }

    const payment = await this.confirmation.confirm(normalized);

    if (!payment) {
      throw new NotFoundException('Payment not found or verification failed.');
    }

    return payment;
  }

  // ---------------------------------------------------------------------------
  // PAYSTACK WEBHOOK
  // ---------------------------------------------------------------------------

  /**
   * What the webhook endpoint does: check the signature, then store the event once and queue it
   * (the webhook inbox). Paystack gets its 200 as soon as the event is safely stored; the work
   * happens from the queue, with retries, in `processWebhookEvent`.
   */
  async receiveWebhook(
    rawBody: string,
    signature: string | undefined,
  ): Promise<void> {
    const event = this.verifyWebhook(rawBody, signature);
    const { duplicate } = await this.webhookInbox.receive({
      provider: 'paystack',
      eventType: event.event,
      rawBody,
    });
    if (duplicate) {
      this.logger.log(`Paystack webhook ${event.event} was already received.`);
    }
  }

  /** Verifies the signature and returns the parsed event; throws 400 on anything invalid. */
  verifyWebhook(
    rawBody: string,
    signature: string | undefined,
  ): PaystackWebhookEvent {
    this.paystack.assertConfigured();

    if (
      !signature ||
      !this.paystack.isValidWebhookSignature(rawBody, signature)
    ) {
      throw new BadRequestException('Invalid Paystack webhook signature.');
    }

    let event: PaystackWebhookEvent;

    try {
      event = JSON.parse(rawBody) as PaystackWebhookEvent;
    } catch {
      throw new BadRequestException('Invalid webhook payload.');
    }
    if (!event || typeof event.event !== 'string') {
      throw new BadRequestException('Webhook event type is required.');
    }
    return event;
  }

  /** Applies a verified webhook event. Called by the webhook consumer, never by the endpoint. */
  async processWebhookEvent(event: PaystackWebhookEvent): Promise<void> {
    if (event.event.startsWith('refund.')) {
      await this.refunds.handleWebhook(event);
      return;
    }

    const reference = event.data?.reference?.trim();

    if (!reference) {
      /**
       * Paystack can send events that don't map to one of our payment rows.
       * They should be acknowledged rather than retried forever.
       */
      return;
    }

    const orderIdFromMetadata =
      (typeof event.data?.metadata?.order_id === 'string'
        ? event.data.metadata.order_id.trim()
        : undefined) ||
      (typeof event.data?.metadata?.orderId === 'string'
        ? event.data.metadata.orderId.trim()
        : undefined);

    if (
      event.event === 'charge.success' ||
      event.data?.status === PAYSTACK_SUCCESS_STATUS
    ) {
      await this.confirmation.confirm(
        reference,
        event.data,
        orderIdFromMetadata,
      );

      return;
    }

    if (event.event === 'charge.failed') {
      await this.confirmation.markFailed(reference);
    }
  }

  // ---------------------------------------------------------------------------
  // USER PAYMENT
  // ---------------------------------------------------------------------------

  async findByOrder(
    userId: string,
    orderId: string,
  ): Promise<PaymentResponseDto> {
    await this.usersService.assertActiveAccount(userId);

    const payment = await this.prisma.payment.findFirst({
      where: {
        orderId,
        userId,
      },
      include: {
        refunds: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { status: true },
        },
      },
    });

    if (!payment) {
      throw new NotFoundException('Payment not found.');
    }

    return {
      ...toPaymentResponse(payment),
      refundStatus: payment.refunds[0]?.status,
    };
  }

  // ---------------------------------------------------------------------------
  // REFUND
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // PAYMENT CONFIRMATION
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // PAYSTACK HTTP
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // MONEY
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // STOCK
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // VENDOR EARNINGS
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // RESPONSE
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // EVENTS
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // ORDER CONFIRMATION EMAIL (SENT ON SUCCESSFUL PAYMENT)
  // ---------------------------------------------------------------------------

  /**
   * Sends the order confirmation email with the PDF invoice. Called by
   * `OrderConfirmationEmailConsumer` for each `payment.confirmed` event; a failure is thrown so
   * the queue retries it (a redelivery of the same event is skipped by the consumer).
   */
  async sendOrderConfirmationEmail(paymentId: string): Promise<void> {
    try {
      const payment = await this.prisma.payment.findUnique({
        where: {
          id: paymentId,
        },

        include: {
          user: {
            select: {
              email: true,
              firstName: true,
              lastName: true,
            },
          },

          order: {
            select: {
              orderNumber: true,
              shippingAddress: true,
              createdAt: true,
              totalAmount: true,
              discountAmount: true,
              discountCode: true,
              finalAmount: true,

              orderItems: {
                include: {
                  product: {
                    select: {
                      name: true,
                    },
                  },
                },
              },
            },
          },
        },
      });

      if (!payment || !payment.user || !payment.order) {
        return;
      }

      const items = payment.order.orderItems.map((item) => ({
        productName: item.product.name,

        quantity: item.quantity,

        price: Number(item.unitPrice),
      }));

      await this.emailService.sendOrderConfirmation(payment.user.email, {
        orderNumber: payment.order.orderNumber,

        customerName:
          `${payment.user.firstName ?? ''} ${
            payment.user.lastName ?? ''
          }`.trim() || 'Valued Customer',

        customerEmail: payment.user.email,

        shippingAddress: payment.order.shippingAddress ?? '',

        totalAmount: Number(payment.order.totalAmount),

        discountAmount: Number(payment.order.discountAmount),

        discountCode: payment.order.discountCode,

        finalAmount: Number(payment.order.finalAmount),

        currency: payment.currency,

        createdAt: payment.order.createdAt,

        items,
      });
    } catch (error) {
      // Thrown, not swallowed: the consumer that calls this retries it, then dead-letters it.
      this.logger.error(
        `Failed to send order confirmation for ${paymentId}`,
        error,
      );
      throw error;
    }
  }
}
