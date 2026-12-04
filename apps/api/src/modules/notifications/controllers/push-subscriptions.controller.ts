import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { AuthenticatedUser } from '@api/modules/auth/types/authenticated-user.types';
import { GetUser } from '@api/common/decorators/get-user.decorator';
import { Message } from '@api/common/decorators/message.decorator';
import { Public } from '@api/common/decorators/public.decorator';
import { WebPushService } from '../services/web-push.service';
import { SubscribePushDto } from '../dto/subscribe-push.dto';
import { UnsubscribePushDto } from '../dto/unsubscribe-push.dto';
import { NotificationPreferencesService } from '../services/notification-preferences.service';
import {
  MAX_PUSH_SUBSCRIPTIONS_PER_USER,
  UnsafePushEndpointError,
  assertSafePushEndpoint,
} from '../utils/push-endpoint.util';

@ApiTags('NOTIFICATIONS - PUSH')
@Controller('notifications/push')
export class PushSubscriptionsController {
  constructor(
    private readonly webPushService: WebPushService,
    private readonly prisma: PrismaService,
    private readonly preferences: NotificationPreferencesService,
    private readonly transactions: TransactionRunnerService,
  ) {}

  @Public()
  @Get('vapid-key')
  @ApiOperation({
    summary: 'Get public VAPID key for browser push registration',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Public VAPID key retrieved',
  })
  @Message('VAPID public key retrieved successfully')
  getVapidKey(): { publicKey: string } {
    return { publicKey: this.webPushService.getPublicKey() };
  }

  @Get('status')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Get this device push subscription and preference state',
  })
  async getStatus(
    @GetUser() user: AuthenticatedUser,
    @Query('endpoint') endpoint?: string,
  ): Promise<{ registered: boolean; pushEnabled: boolean }> {
    const [subscription, preferences] = await Promise.all([
      endpoint
        ? this.prisma.pushSubscription.findFirst({
            where: { endpoint, userId: user.id, role: user.role },
            select: { id: true },
          })
        : Promise.resolve(null),
      this.preferences.getPreferences(user.id, user.role),
    ]);
    return {
      registered: Boolean(subscription),
      pushEnabled: preferences.pushEnabled,
    };
  }

  @Post('subscribe')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Register browser WebPush subscription for user' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Push subscription saved',
  })
  @Message('Push subscription registered successfully')
  async subscribe(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: SubscribePushDto,
  ) {
    try {
      await assertSafePushEndpoint(dto.endpoint);
    } catch (error) {
      if (error instanceof UnsafePushEndpointError) {
        throw new BadRequestException('Push endpoint is not allowed');
      }
      throw error;
    }

    const existing = await this.prisma.pushSubscription.findUnique({
      where: { endpoint: dto.endpoint },
      select: { userId: true, role: true },
    });
    const alreadyOwned =
      existing?.userId === user.id && existing.role === user.role;
    if (!alreadyOwned) {
      const registered = await this.prisma.pushSubscription.count({
        where: { userId: user.id, role: user.role },
      });
      if (registered >= MAX_PUSH_SUBSCRIPTIONS_PER_USER) {
        throw new BadRequestException(
          `You can register at most ${MAX_PUSH_SUBSCRIPTIONS_PER_USER} devices for push notifications`,
        );
      }
    }

    // The saved device and `push.subscription_added` (a new device, or one that changed hands) commit together.
    const subscription = await this.transactions.run(
      async (ctx) => {
        const saved = await ctx.tx.pushSubscription.upsert({
          where: { endpoint: dto.endpoint },
          create: {
            userId: user.id,
            role: user.role,
            endpoint: dto.endpoint,
            p256dh: dto.keys.p256dh,
            auth: dto.keys.auth,
            userAgent: dto.userAgent,
          },
          update: {
            userId: user.id,
            role: user.role,
            p256dh: dto.keys.p256dh,
            auth: dto.keys.auth,
            userAgent: dto.userAgent,
          },
        });
        if (!alreadyOwned) {
          await ctx.publish({
            type: 'push.subscription_added',
            aggregate: { type: 'push_subscription', id: saved.id },
            actor: { type: 'user', id: user.id },
            payload: { userId: user.id, subscriptionId: saved.id },
          });
        }
        return saved;
      },
      { name: 'push.subscribe' },
    );

    return {
      id: subscription.id,
      endpoint: subscription.endpoint,
      createdAt: subscription.createdAt,
    };
  }

  @Post('unsubscribe')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Unregister browser WebPush subscription' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Push subscription removed',
  })
  @Message('Push subscription removed successfully')
  async unsubscribe(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: UnsubscribePushDto,
  ) {
    await this.transactions.run(
      async (ctx) => {
        const where = {
          endpoint: dto.endpoint,
          userId: user.id,
          role: user.role,
        };
        const owned = await ctx.tx.pushSubscription.findMany({
          where,
          select: { id: true },
        });
        if (owned.length === 0) return;
        const removed = await ctx.tx.pushSubscription.deleteMany({ where });
        if (removed.count === 0) return;
        for (const sub of owned) {
          await ctx.publish({
            type: 'push.subscription_removed',
            aggregate: { type: 'push_subscription', id: sub.id },
            actor: { type: 'user', id: user.id },
            payload: { userId: user.id, subscriptionId: sub.id },
          });
        }
      },
      { name: 'push.unsubscribe' },
    );

    return { success: true };
  }

  @Post('test')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Send a test push notification to user registered devices',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Test push notification dispatched',
  })
  @Message('Test push notification sent successfully')
  async sendTestPush(@GetUser() user: AuthenticatedUser) {
    await this.webPushService.sendToUser(user.id, user.role, {
      title: 'NUTS Push Notifications Active',
      body: 'Your device is connected! You will receive real-time order, payment, and security alerts.',
      icon: '/favicon.svg',
      url: '/notifications',
      data: {
        type: 'SYSTEM_ANNOUNCEMENT',
        timestamp: Date.now(),
      },
    });

    // Deliberately generic: reporting how many devices answered would let a caller probe
    // whether an endpoint it registered is reachable.
    return { requested: true };
  }
}
