import type { CartRecoveryActivityContract } from '@api/infrastructure/workflows/workflows/cart-recovery.workflow';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ROLE } from '@prisma/client';
import { NotificationPriority, NotificationType } from '@prisma/client';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { RABBITMQ_ROUTING_KEYS } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { EmailTemplatesService } from '@api/infrastructure/mail/email-templates.service';
import { createUnsubscribeToken } from '@api/common/utils/unsubscribe-token.util';

@Injectable()
export class CartRecoveryActivities implements CartRecoveryActivityContract {
  private readonly logger = new Logger(CartRecoveryActivities.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunnerService,
    private readonly emailTemplates: EmailTemplatesService,
    private readonly config: ConfigService,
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

    // A cart reminder is promotional, so the email goes only to people who opted in to promotions
    // (off by default), and it carries a signed one-click unsubscribe link. The in-app notice below
    // is unaffected.
    const preference = await this.prisma.notificationPreference.findUnique({
      where: { userId_role: { userId, role: ROLE.USER } },
      select: { emailEnabled: true, marketingPromos: true },
    });
    const mayEmail =
      preference?.marketingPromos === true && preference.emailEnabled;
    const token = createUnsubscribeToken(
      this.config.getOrThrow<string>('JWT_SECRET'),
      { userId, category: 'marketingPromos' },
    );
    const unsubscribeUrl = `${this.config.get<string>('BASE_URL', 'http://localhost:3001')}/api/v1/notifications/unsubscribe?token=${encodeURIComponent(token)}`;
    const html = mayEmail
      ? this.emailTemplates.abandonedCartReminder({
          firstName: cart.user.firstName,
          itemCount,
          totalAmount,
          currency: 'NGN',
          reminderType: 'first',
          unsubscribeUrl,
        })
      : '';

    // One transaction: the cart is marked alerted, the email and the notice are queued as commands
    // in the outbox, and `cart.abandoned` and `cart.reminder_sent` are announced. A Temporal retry finds the cart already
    // marked and sends nothing twice (the old order queued first and marked after, so a crash between
    // the two reminded the shopper again).
    const sent = await this.transactions.run(
      async (ctx) => {
        const marked = await ctx.tx.cart.updateMany({
          where: { id: cartId, checkedOut: false, abandonedCartAlerted: false },
          data: { abandonedCartAlerted: true },
        });
        if (marked.count === 0) return false;

        if (mayEmail) {
          await ctx.emit(
            'email',
            cartId,
            RABBITMQ_ROUTING_KEYS.EMAIL_DISPATCH,
            {
              to: cart.user.email,
              subject: 'You left something in your cart!',
              html,
              type: 'abandoned_cart',
              metadata: { cartId, userId },
            },
          );
        }

        await ctx.emit(
          'notification',
          `cart-reminder:${cartId}`,
          RABBITMQ_ROUTING_KEYS.NOTIFICATION_DISPATCH,
          {
            userId,
            role: ROLE.USER,
            type: NotificationType.SYSTEM_ANNOUNCEMENT,
            title: 'Items waiting in your cart!',
            message:
              'You have items saved in your cart. Check them out before they sell out.',
            priority: NotificationPriority.LOW,
            link: '/cart',
            metadata: { cartId },
            dedupeKey: `cart-reminder:${cartId}`,
          },
        );

        await ctx.publish({
          type: 'cart.abandoned',
          aggregate: { type: 'cart', id: cartId },
          payload: { cartId, userId, itemCount },
        });

        await ctx.publish({
          type: 'cart.reminder_sent',
          aggregate: { type: 'cart', id: cartId },
          payload: { cartId, userId, channels: ['email', 'notification'] },
        });
        return true;
      },
      { name: 'cart-recovery.reminder' },
    );
    if (!sent) return;

    this.logger.log(
      `Sent abandoned cart reminder for cart ${cartId} (user ${userId}) via Temporal.`,
    );
  }
}
