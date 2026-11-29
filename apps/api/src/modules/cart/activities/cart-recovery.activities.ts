import type { CartRecoveryActivityContract } from '@api/infrastructure/workflows/workflows/cart-recovery.workflow';
import { Injectable, Logger } from '@nestjs/common';
import { ROLE } from '@prisma/client';
import { NotificationPriority, NotificationType } from '@prisma/client';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { EmailTemplatesService } from '@api/infrastructure/mail/email-templates.service';

@Injectable()
export class CartRecoveryActivities implements CartRecoveryActivityContract {
  private readonly logger = new Logger(CartRecoveryActivities.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rabbitmq: RabbitMQService,
    private readonly emailTemplates: EmailTemplatesService,
  ) {}

  async isCartAbandoned(cartId: string): Promise<boolean> {
    const cart = await this.prisma.cart.findUnique({
      where: { id: cartId },
      select: { checkedOut: true, _count: { select: { cartItems: true } } },
    });
    if (!cart) return false;
    return !cart.checkedOut && cart._count.cartItems > 0;
  }

  async sendAbandonedCartReminder(
    cartId: string,
    userId: string,
  ): Promise<void> {
    const cart = await this.prisma.cart.findUnique({
      where: { id: cartId },
      select: {
        checkedOut: true,
        abandonedCartAlerted: true,
        cartItems: { select: { quantity: true, totalPrice: true } },
        user: { select: { email: true, firstName: true } },
      },
    });

    if (
      !cart ||
      cart.checkedOut ||
      cart.abandonedCartAlerted ||
      !cart.cartItems.length
    )
      return;

    const totalAmount = cart.cartItems.reduce(
      (s, i) => s + Number(i.totalPrice),
      0,
    );
    const itemCount = cart.cartItems.reduce((s, i) => s + i.quantity, 0);

    const html = this.emailTemplates.abandonedCartReminder({
      firstName: cart.user.firstName,
      itemCount,
      totalAmount,
      currency: 'NGN',
      reminderType: 'first',
    });

    await this.rabbitmq.publish(RABBITMQ_QUEUES.EMAILS, {
      to: cart.user.email,
      subject: 'You left something in your cart!',
      html,
      type: 'abandoned_cart',
      metadata: { cartId, userId },
    });

    await this.rabbitmq.publish(RABBITMQ_QUEUES.NOTIFICATIONS, {
      userId,
      role: ROLE.USER,
      type: NotificationType.SYSTEM_ANNOUNCEMENT,
      title: 'Items waiting in your cart!',
      message:
        'You have items saved in your cart. Check them out before they sell out.',
      priority: NotificationPriority.LOW,
      link: '/cart',
      metadata: { cartId },
    });

    await this.prisma.cart.updateMany({
      where: { id: cartId, checkedOut: false },
      data: { abandonedCartAlerted: true },
    });

    this.logger.log(
      `Sent abandoned cart reminder for cart ${cartId} (user ${userId}) via Temporal.`,
    );
  }
}
