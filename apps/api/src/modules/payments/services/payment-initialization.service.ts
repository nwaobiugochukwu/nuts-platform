import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OrderStatus, PaymentStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { PAYSTACK_TRANSACTION_INI_URL } from '@api/common/constants/payment.constants';
import { UsersService } from '@api/modules/users/services/users.service';
import { PaystackClientService } from './paystack-client.service';
import { PaymentConfirmationService } from './payment-confirmation.service';
import { toPaystackAmount } from '../utils/payment-money.util';
import { InitializePaymentResponseDto } from '../dto/payment-response.dto';
import type {
  PaystackApiResponse,
  PaystackInitializeData,
  PaystackInitializePayload,
} from '../types/paystack.types';

/**
 * Starting a payment for an order: check the order can still be paid, claim one Paystack reference
 * atomically, ask Paystack for the checkout link, and store the link with the "payment initiated"
 * event in one transaction. A retry gets the stored link back, and a zero-total order (a 100% voucher)
 * is settled through the same confirmation path as a paid one.
 */
@Injectable()
export class PaymentInitializationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly config: ConfigService,
    private readonly paystack: PaystackClientService,
    private readonly transactions: TransactionRunnerService,
    private readonly confirmation: PaymentConfirmationService,
  ) {}

  async initializeForOrder(
    userId: string,
    orderId: string,
  ): Promise<InitializePaymentResponseDto> {
    await this.usersService.assertActiveAccount(userId);

    this.paystack.assertConfigured();

    /**
     * orderId is unique in Payment, therefore findUnique is preferable to
     * findFirst.
     */
    const payment = await this.prisma.payment.findUnique({
      where: {
        orderId,
      },
      select: {
        id: true,
        amount: true,
        status: true,
        currency: true,
        transactionReference: true,
        paymentLink: true,
        order: {
          select: {
            id: true,
            orderNumber: true,
            userId: true,
            status: true,
          },
        },
        user: {
          select: {
            email: true,
          },
        },
      },
    });

    if (!payment || payment.order.userId !== userId) {
      throw new NotFoundException('Payment not found for this order');
    }

    if (payment.order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException('Cannot pay for a cancelled order.');
    }

    if (payment.order.status === OrderStatus.REFUNDED) {
      throw new BadRequestException('This order has been refunded.');
    }

    if (
      payment.order.status === OrderStatus.REFUND_PENDING ||
      payment.status === PaymentStatus.REFUND_PENDING
    ) {
      throw new BadRequestException(
        'A refund is already being processed for this order.',
      );
    }

    if (payment.status === PaymentStatus.SUCCESS) {
      throw new BadRequestException('Order is already paid.');
    }

    if (payment.status === PaymentStatus.REFUNDED) {
      throw new BadRequestException('This payment has already been refunded.');
    }

    if (new Prisma.Decimal(payment.amount).isZero()) {
      return this.settleZeroTotalOrder({
        id: payment.id,
        orderId: payment.order.id,
        transactionReference: payment.transactionReference,
      });
    }

    /**
     * If Paystack initialization already succeeded, simply return the stored
     * authorization URL.
     *
     * This makes initialization idempotent for normal retries.
     */
    if (payment.paymentLink && payment.transactionReference) {
      return {
        authorizationUrl: payment.paymentLink,

        reference: payment.transactionReference,

        paymentId: payment.id,
      };
    }

    /**
     * Claim a reference atomically.
     *
     * This prevents two simultaneous initialize requests from generating
     * different Paystack references for the same payment.
     */
    let reference = payment.transactionReference;

    if (!reference) {
      const generated = this.generateReference();

      const claimed = await this.prisma.payment.updateMany({
        where: {
          id: payment.id,
          status: PaymentStatus.PENDING,
          transactionReference: null,
        },
        data: {
          transactionReference: generated,
          paymentMethod: 'paystack',
        },
      });

      if (claimed.count === 1) {
        reference = generated;
      } else {
        /**
         * Another request won the race.
         * Read its reference instead of creating another one.
         */
        const latest = await this.prisma.payment.findUnique({
          where: {
            id: payment.id,
          },
          select: {
            transactionReference: true,
            paymentLink: true,
          },
        });

        if (latest?.paymentLink && latest.transactionReference) {
          return {
            authorizationUrl: latest.paymentLink,

            reference: latest.transactionReference,

            paymentId: payment.id,
          };
        }

        reference = latest?.transactionReference ?? generated;
      }
    }

    if (!payment.user) {
      throw new BadRequestException(
        'This payment is no longer linked to an account.',
      );
    }

    const amountKobo = toPaystackAmount(payment.amount);

    const payload: PaystackInitializePayload = {
      email: payment.user.email,

      amount: amountKobo,

      currency: payment.currency.toUpperCase(),

      reference,

      metadata: {
        order_id: orderId,

        order_number: payment.order.orderNumber,

        user_id: userId,

        custom_fields: [
          {
            display_name: 'Order',

            variable_name: 'order_number',

            value: payment.order.orderNumber,
          },
        ],
      },
    };

    const callbackUrl = this.resolveCallbackUrl();

    if (callbackUrl) {
      payload.callback_url = callbackUrl;
    }

    const result = await this.paystack.post<
      PaystackApiResponse<PaystackInitializeData>
    >(PAYSTACK_TRANSACTION_INI_URL, payload);

    if (!result.status || !result.data?.authorization_url) {
      throw new ServiceUnavailableException(
        result.message || 'Paystack initialization failed.',
      );
    }

    /**
     * Only update the row we claimed.
     *
     * This protects the payment from an old concurrent request overwriting
     * the reference/link produced by another request.
     */
    const storedReference = result.data.reference;
    const storedLink = result.data.authorization_url;
    await this.transactions.run(
      async (ctx) => {
        const stored = await ctx.tx.payment.updateMany({
          where: {
            id: payment.id,
            status: PaymentStatus.PENDING,
            transactionReference: reference,
          },
          data: {
            transactionReference: storedReference,

            paymentLink: storedLink,

            paymentMethod: 'paystack',
          },
        });
        if (stored.count !== 1) return;

        // The checkout session exists only if the row was stored: publish the fact with it.
        await ctx.publish({
          type: DomainEvents.PAYMENT_INITIATED,
          aggregate: { type: 'payment', id: payment.id },
          actor: { type: 'user', id: userId },
          payload: {
            paymentId: payment.id,
            orderId: payment.order.id,
            orderNumber: payment.order.orderNumber,
            userId,
            amount: payment.amount.toString(),
            currency: payment.currency,
            reference: storedReference,
          },
        });
      },
      { name: 'payment.initiate' },
    );

    return {
      authorizationUrl: result.data.authorization_url,

      accessCode: result.data.access_code,

      reference: result.data.reference,

      paymentId: payment.id,
    };
  }

  private resolveCallbackUrl(): string | undefined {
    const configuredCallback = this.config
      .get<string>('PAYSTACK_CALLBACK_URL')
      ?.trim();
    const storefrontOrigin = this.config
      .get<string>('ALLOWED_ORIGINS')
      ?.split(',')[0]
      ?.trim();
    const fallbackCallback = storefrontOrigin
      ? `${storefrontOrigin.replace(/\/+$/, '')}/order-success`
      : undefined;
    return configuredCallback || fallbackCallback;
  }

  /**
   * An order whose total is exactly zero (a 100% discount) has nothing to
   * charge, and Paystack rejects zero-amount transactions. Settle it through
   * the same confirmation path as a paid order so stock, vendor earnings,
   * notifications and cart handling all behave identically.
   *
   * Only reachable when the SERVER-SIDE payment amount is zero.
   */
  private async settleZeroTotalOrder(payment: {
    id: string;
    orderId: string;
    transactionReference: string | null;
  }): Promise<InitializePaymentResponseDto> {
    const reference = payment.transactionReference ?? `FREE-${randomUUID()}`;

    if (!payment.transactionReference) {
      await this.prisma.payment.updateMany({
        where: {
          id: payment.id,
          status: PaymentStatus.PENDING,
          transactionReference: null,
        },
        data: { transactionReference: reference, paymentMethod: 'discount' },
      });
    }

    const stored = await this.prisma.payment.findUnique({
      where: { id: payment.id },
      select: { transactionReference: true },
    });
    const finalReference = stored?.transactionReference ?? reference;

    await this.confirmation.confirm(
      finalReference,
      undefined,
      payment.orderId,
      true,
    );

    const callback = this.resolveCallbackUrl();
    const separator = callback?.includes('?') ? '&' : '?';
    return {
      authorizationUrl: callback
        ? `${callback}${separator}reference=${encodeURIComponent(finalReference)}`
        : `/order/${payment.orderId}`,
      reference: finalReference,
      paymentId: payment.id,
    };
  }

  private generateReference(): string {
    /**
     * UUID randomness is preferable to Math.random() for transaction
     * references.
     */
    return `nuts_${randomUUID().replace(/-/g, '')}`;
  }
}
