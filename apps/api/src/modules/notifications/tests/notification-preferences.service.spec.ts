import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { ROLE } from '@prisma/client';
import { NotificationPreferencesService } from '../services/notification-preferences.service';

describe('NotificationPreferencesService', () => {
  let service: NotificationPreferencesService;
  let runner: FakeTransactionRunner;
  let prisma: {
    notificationPreference: {
      findUnique: jest.Mock;
      create: jest.Mock;
      upsert: jest.Mock;
    };
  };

  beforeEach(() => {
    prisma = {
      notificationPreference: {
        findUnique: jest.fn(),
        create: jest.fn(),
        upsert: jest.fn(),
      },
    };
    runner = new FakeTransactionRunner(prisma);
    service = new NotificationPreferencesService(
      prisma as never,
      runner as never,
    );
  });

  describe('updatePreferences', () => {
    it('saves and announces which preferences changed, in one transaction', async () => {
      prisma.notificationPreference.upsert.mockResolvedValue({ id: 'p-1' });

      await service.updatePreferences('user-1', ROLE.USER, {
        pushEnabled: false,
        marketingPromos: true,
      });

      expect(runner.runs).toEqual(['notification-preferences.update']);
      expect(runner.published).toEqual([
        {
          type: 'notification.preferences_changed',
          aggregate: { type: 'notification', id: 'user-1:USER' },
          actor: { type: 'user', id: 'user-1' },
          payload: {
            userId: 'user-1',
            role: 'USER',
            changed: ['pushEnabled', 'marketingPromos'],
          },
        },
      ]);
    });

    it('announces nothing when the save fails', async () => {
      runner.discardOnRollback = true;
      prisma.notificationPreference.upsert.mockRejectedValue(
        new Error('db down'),
      );

      await expect(
        service.updatePreferences('user-1', ROLE.VENDOR, {
          emailEnabled: false,
        }),
      ).rejects.toThrow('db down');
      expect(runner.published).toEqual([]);
    });
  });

  it('always allows securityAlerts regardless of preferences', async () => {
    const allowed = await service.canSend(
      'user-1',
      ROLE.USER,
      'email',
      'securityAlerts',
    );
    expect(allowed).toBe(true);
    expect(prisma.notificationPreference.findUnique).not.toHaveBeenCalled();
  });

  it('returns false when channel is disabled in user preferences', async () => {
    prisma.notificationPreference.findUnique.mockResolvedValue({
      emailEnabled: false,
      inAppEnabled: true,
      pushEnabled: true,
      orderUpdates: true,
      paymentAlerts: true,
      inventoryAlerts: true,
      marketingPromos: false,
    });

    const allowed = await service.canSend(
      'user-1',
      ROLE.USER,
      'email',
      'orderUpdates',
    );
    expect(allowed).toBe(false);
  });

  it('returns false when category is opted out in user preferences', async () => {
    prisma.notificationPreference.findUnique.mockResolvedValue({
      emailEnabled: true,
      inAppEnabled: true,
      pushEnabled: true,
      orderUpdates: true,
      paymentAlerts: true,
      inventoryAlerts: true,
      marketingPromos: false,
    });

    const allowed = await service.canSend(
      'user-1',
      ROLE.USER,
      'push',
      'marketingPromos',
    );
    expect(allowed).toBe(false);
  });

  it('creates default preferences when none exist', async () => {
    prisma.notificationPreference.findUnique.mockResolvedValue(null);
    prisma.notificationPreference.create.mockResolvedValue({
      userId: 'user-1',
      role: ROLE.USER,
      emailEnabled: true,
      inAppEnabled: true,
      pushEnabled: true,
      orderUpdates: true,
      paymentAlerts: true,
      inventoryAlerts: true,
      marketingPromos: false,
    });

    const prefs = await service.getPreferences('user-1', ROLE.USER);
    expect(prefs.marketingPromos).toBe(false);
    expect(prisma.notificationPreference.create).toHaveBeenCalled();
  });
});
