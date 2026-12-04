import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import type {
  SecurityAccountLockedPayload,
  SecurityTokenReuseDetectedPayload,
} from '@api/infrastructure/messaging/events/event-payloads.types';
import { ProcessedEventService } from '@api/infrastructure/messaging/idempotency/processed-event.service';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import {
  RABBITMQ_QUEUES,
  RABBITMQ_ROUTING_KEYS,
} from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { NotificationPriority, NotificationType, ROLE } from '@prisma/client';

/**
 * `user.password_changed` is deliberately not bound here: the user-emails consumer already sends the
 * "your password was changed" email, and binding it again would send a second one.
 */
const HANDLED_TYPES = [
  DomainEvents.SECURITY_ACCOUNT_LOCKED,
  DomainEvents.SECURITY_TOKEN_REUSE_DETECTED,
] as const;

interface Account {
  id: string;
  email: string;
  role: ROLE;
}

interface Notice {
  subject: string;
  title: string;
  message: string;
  link: string;
  kind: string;
}

const LINK: Record<ROLE, string> = {
  [ROLE.USER]: '/account',
  [ROLE.VENDOR]: '/vendor/settings',
  [ROLE.ADMIN]: '/admin',
};

/**
 * Tells the person behind an account when something security-relevant happened to it: too many failed
 * sign-ins locked it, or a refresh token was replayed (a sign that it was stolen) and the session
 * was revoked. The notice is an email and an in-app message, both queued as commands in one
 * transaction. Security notices are not marketing: the in-app message is in the `securityAlerts`
 * category, which preferences cannot switch off. A lock for an address that belongs to no account sends
 * nothing (this must not become a way to mail strangers). Redelivery is skipped by event id, and the
 * in-app message carries a dedupe key built from the event id.
 */
@Injectable()
export class SecurityAlertsConsumer implements OnModuleInit {
  private readonly logger = new Logger(SecurityAlertsConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunnerService,
    private readonly processed: ProcessedEventService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.SECURITY_ALERTS,
      async (raw) => {
        const event = parseEnvelope(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        await this.processed.runOnce('security-alerts', event.eventId, () =>
          this.dispatch(event.type, event.eventId, event.payload),
        );
      },
    );
  }

  private async dispatch(
    type: string,
    eventId: string,
    payload: unknown,
  ): Promise<void> {
    switch (type) {
      case DomainEvents.SECURITY_ACCOUNT_LOCKED:
        return this.handleLocked(
          eventId,
          payload as SecurityAccountLockedPayload,
        );
      case DomainEvents.SECURITY_TOKEN_REUSE_DETECTED:
        return this.handleReuse(
          eventId,
          payload as SecurityTokenReuseDetectedPayload,
        );
      default:
        throw new PermanentConsumerError(`No handler for ${type}`);
    }
  }

  private async handleLocked(
    eventId: string,
    payload: SecurityAccountLockedPayload,
  ): Promise<void> {
    if (!payload.email) {
      throw new PermanentConsumerError('security.account_locked has no email');
    }
    const account = await this.findByEmail(payload.email, payload.role);
    if (!account) {
      this.logger.log('Account lock for an address with no account: no notice');
      return;
    }
    const minutes = Math.max(
      1,
      Math.round((new Date(payload.until).getTime() - Date.now()) / 60_000),
    );
    await this.notify(account, eventId, {
      kind: 'account-locked',
      subject: 'Your account was temporarily locked',
      title: 'Account temporarily locked',
      message: `There were too many failed sign-in attempts on your account, so sign-in is paused for about ${minutes} minutes. If this was not you, reset your password once the pause ends.`,
      link: LINK[account.role],
    });
  }

  private async handleReuse(
    eventId: string,
    payload: SecurityTokenReuseDetectedPayload,
  ): Promise<void> {
    if (!payload.userId || !payload.role) {
      throw new PermanentConsumerError(
        'security.token_reuse_detected has no userId or role',
      );
    }
    const account = await this.findById(payload.userId, payload.role);
    if (!account) return;
    const where =
      payload.scope === 'ALL_SESSIONS'
        ? 'You were signed out on all your devices.'
        : 'One of your sessions was signed out.';
    await this.notify(account, eventId, {
      kind: 'token-reuse',
      subject: 'We signed you out for your security',
      title: 'Suspicious sign-in activity',
      message: `We detected an old sign-in token being used again, which can mean it was copied. ${where} If this was not you, change your password now.`,
      link: LINK[account.role],
    });
  }

  private async findByEmail(
    email: string,
    role?: SecurityAccountLockedPayload['role'],
  ): Promise<Account | null> {
    const select = { id: true, email: true } as const;
    if (role === ROLE.VENDOR) {
      const vendor = await this.prisma.vendor.findUnique({
        where: { email },
        select,
      });
      return vendor ? { ...vendor, role: ROLE.VENDOR } : null;
    }
    // `email:<address>` identifiers are shared by shoppers and admins: the shopper is tried first.
    const user = await this.prisma.user.findUnique({
      where: { email },
      select,
    });
    if (user) return { ...user, role: ROLE.USER };
    const admin = await this.prisma.admin.findUnique({
      where: { email },
      select,
    });
    return admin ? { ...admin, role: ROLE.ADMIN } : null;
  }

  private async findById(id: string, role: string): Promise<Account | null> {
    const select = { id: true, email: true } as const;
    if (role === ROLE.VENDOR) {
      const row = await this.prisma.vendor.findUnique({
        where: { id },
        select,
      });
      return row ? { ...row, role: ROLE.VENDOR } : null;
    }
    if (role === ROLE.ADMIN) {
      const row = await this.prisma.admin.findUnique({ where: { id }, select });
      return row ? { ...row, role: ROLE.ADMIN } : null;
    }
    const row = await this.prisma.user.findUnique({ where: { id }, select });
    return row ? { ...row, role: ROLE.USER } : null;
  }

  /** The email and the in-app notice are queued as commands in one transaction. */
  private async notify(
    account: Account,
    eventId: string,
    notice: Notice,
  ): Promise<void> {
    const dedupeKey = `SECURITY:${notice.kind}:${eventId}`;
    await this.transactions.run(
      async (ctx) => {
        await ctx.emit(
          'email',
          dedupeKey,
          RABBITMQ_ROUTING_KEYS.EMAIL_DISPATCH,
          {
            to: account.email,
            subject: notice.subject,
            html: `<p>${notice.message}</p>`,
            text: notice.message,
            type: `security_${notice.kind.replace(/-/g, '_')}`,
            metadata: { eventId },
          },
        );
        await ctx.emit(
          'notification',
          dedupeKey,
          RABBITMQ_ROUTING_KEYS.NOTIFICATION_DISPATCH,
          {
            userId: account.id,
            role: account.role,
            type: NotificationType.SYSTEM_ANNOUNCEMENT,
            title: notice.title,
            message: notice.message,
            priority: NotificationPriority.HIGH,
            link: notice.link,
            metadata: { eventId },
            dedupeKey,
            category: 'securityAlerts',
          },
        );
      },
      { name: 'security-alerts.notify' },
    );
  }
}
