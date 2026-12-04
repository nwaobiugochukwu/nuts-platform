import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ROLE } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import webpush, { PushSubscription as WebPushSubscription } from 'web-push';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { getErrorMessage } from '@api/common/utils/error-details.util';
import {
  PUSH_REQUEST_TIMEOUT_MS,
  UnsafePushEndpointError,
  assertSafePushEndpoint,
  createSafePushAgent,
} from '../utils/push-endpoint.util';
import { checkVapidKeys } from '../utils/vapid-keys.util';

export interface PushNotificationPayload {
  title: string;
  body: string;
  icon?: string;
  badge?: string;
  url?: string;
  /** Collapses duplicates of the SAME notification on the device. */
  tag?: string;
  data?: Record<string, unknown>;
}

@Injectable()
export class WebPushService implements OnModuleInit {
  private readonly logger = new Logger(WebPushService.name);
  private isConfigured = false;
  private publicKey = '';
  // Re-validates the address actually connected to, so DNS rebinding cannot reach internal hosts.
  private readonly agent = createSafePushAgent();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly transactions: TransactionRunnerService,
  ) {}

  onModuleInit(): void {
    const publicKey = this.config.get<string>('VAPID_PUBLIC_KEY');
    const privateKey = this.config.get<string>('VAPID_PRIVATE_KEY');
    const subject =
      this.config.get<string>('VAPID_SUBJECT') || 'mailto:support@nuts.com';

    if (publicKey && privateKey) {
      // A bad pair would otherwise only show up as a vague browser error on every device.
      const check = checkVapidKeys(publicKey, privateKey);
      if (!check.ok) {
        this.logger.error(
          `Web push is OFF: ${check.reason}. Browsers cannot subscribe until this is fixed.`,
        );
        return;
      }
      try {
        webpush.setVapidDetails(subject, publicKey, privateKey);
        this.publicKey = publicKey;
        this.isConfigured = true;
        this.logger.log('WebPush (VAPID) engine initialized successfully.');
      } catch (err) {
        this.logger.warn(
          `Failed initializing WebPush VAPID details: ${getErrorMessage(err)}`,
        );
      }
    } else {
      this.logger.warn(
        'VAPID keys not configured. WebPush will run in no-op mode.',
      );
    }
  }

  getPublicKey(): string {
    return this.publicKey;
  }

  /**
   * Dispatches a push notification to all active devices registered to a user.
   * Automatically cleans up dead subscriptions (410 Gone / 404 Not Found).
   */
  async sendToUser(
    userId: string,
    role: ROLE,
    payload: PushNotificationPayload,
  ): Promise<number> {
    if (!this.isConfigured) return 0;

    const subscriptions = await this.prisma.pushSubscription.findMany({
      where: { userId, role },
    });

    if (subscriptions.length === 0) return 0;

    const jsonPayload = JSON.stringify({
      title: payload.title,
      body: payload.body,
      icon: payload.icon || '/favicon.svg',
      badge: payload.badge || '/favicon.svg',
      url: payload.url || '/',
      // Same notification delivered twice (two endpoints, a retry) shows once; distinct
      // notifications never replace each other.
      tag: payload.tag || randomUUID(),
      data: payload.data || {},
    });

    let delivered = 0;
    const dead: Array<{
      id: string;
      endpoint: string;
      statusCode?: number;
      reason: 'GONE' | 'UNSAFE_ENDPOINT';
    }> = [];

    await Promise.allSettled(
      subscriptions.map(async (sub) => {
        const pushSubscription: WebPushSubscription = {
          endpoint: sub.endpoint,
          keys: {
            p256dh: sub.p256dh,
            auth: sub.auth,
          },
        };

        try {
          // Rows saved before this check existed, or whose DNS has since changed, are
          // rejected here instead of being contacted.
          await assertSafePushEndpoint(sub.endpoint);
          await webpush.sendNotification(pushSubscription, jsonPayload, {
            TTL: 86400, // 24-hour delivery window
            timeout: PUSH_REQUEST_TIMEOUT_MS,
            agent: this.agent,
          });
          delivered++;
        } catch (err: unknown) {
          const statusCode = (err as { statusCode?: number })?.statusCode;
          // 404 or 410 indicates the client unregistered or the subscription expired;
          // an unsafe endpoint can never become valid, so it is dropped too.
          if (
            statusCode === 404 ||
            statusCode === 410 ||
            (err instanceof UnsafePushEndpointError && !err.transient)
          ) {
            dead.push({
              id: sub.id,
              endpoint: sub.endpoint,
              ...(statusCode !== undefined ? { statusCode } : {}),
              reason: statusCode === undefined ? 'UNSAFE_ENDPOINT' : 'GONE',
            });
          } else {
            this.logger.warn(
              `Push notification delivery failed for ${sub.endpoint}: ${getErrorMessage(err)}`,
            );
          }
        }
      }),
    );

    // Prune dead subscriptions, and announce each as `push.delivery_failed` in the same transaction.
    if (dead.length > 0) {
      try {
        const removed = await this.transactions.run(
          async (ctx) => {
            const res = await ctx.tx.pushSubscription.deleteMany({
              where: { endpoint: { in: dead.map((d) => d.endpoint) } },
            });
            if (res.count > 0) {
              for (const sub of dead) {
                await ctx.publish({
                  type: 'push.delivery_failed',
                  aggregate: { type: 'push_subscription', id: sub.id },
                  actor: { type: 'system' },
                  payload: {
                    userId,
                    subscriptionId: sub.id,
                    ...(sub.statusCode !== undefined
                      ? { statusCode: sub.statusCode }
                      : {}),
                    reason: sub.reason,
                  },
                });
              }
            }
            return res.count;
          },
          { name: 'web-push.prune' },
        );
        this.logger.log(
          `Pruned ${removed} expired/unregistered push subscription(s).`,
        );
      } catch (err) {
        this.logger.warn(
          `Could not prune dead push subscriptions: ${getErrorMessage(err)}`,
        );
      }
    }

    return delivered;
  }
}
