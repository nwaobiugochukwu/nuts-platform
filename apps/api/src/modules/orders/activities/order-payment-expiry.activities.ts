import type { OrderPaymentExpiryActivityContract } from '@api/infrastructure/workflows/workflows/order-payment-expiry.workflow';
import { Injectable, Logger } from '@nestjs/common';
import { OrdersService } from '@api/modules/orders/services/orders.service';

@Injectable()
export class OrderPaymentExpiryActivities implements OrderPaymentExpiryActivityContract {
  private readonly logger = new Logger(OrderPaymentExpiryActivities.name);

  constructor(private readonly orders: OrdersService) {}

  async cancelExpiredOrder(orderId: string): Promise<void> {
    const cancelled = await this.orders.cancelExpiredPendingOrder(
      orderId,
      'Payment window expired (Temporal timer)',
    );
    if (cancelled) {
      this.logger.log(`Cancelled expired order ${orderId} via Temporal.`);
    } else {
      this.logger.debug(
        `Order ${orderId} was already settled; no action taken.`,
      );
    }
  }
}
