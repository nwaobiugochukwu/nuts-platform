import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { ConfigService } from '@nestjs/config';
import { ROLE } from '@prisma/client';
import webpush from 'web-push';
import { WebPushService } from '../services/web-push.service';
import {
  PUSH_REQUEST_TIMEOUT_MS,
  UnsafePushEndpointError,
  assertSafePushEndpoint,
} from '../utils/push-endpoint.util';

// web-push is mocked below, so real keys come from the real module.
const vapid = jest
  .requireActual<typeof import('web-push')>('web-push')
  .generateVAPIDKeys();

jest.mock('web-push', () => ({
  __esModule: true,
  default: { setVapidDetails: jest.fn(), sendNotification: jest.fn() },
}));

jest.mock('../utils/push-endpoint.util', () => ({
  ...jest.requireActual('../utils/push-endpoint.util'),
  assertSafePushEndpoint: jest.fn(),
}));

const sendNotification = webpush.sendNotification as jest.Mock;
const assertSafe = assertSafePushEndpoint as jest.Mock;

describe('WebPushService', () => {
  let service: WebPushService;
  let prisma: {
    pushSubscription: {
      findMany: jest.Mock;
      deleteMany: jest.Mock;
    };
  };
  let config: {
    get: jest.Mock;
  };
  let runner: FakeTransactionRunner;

  const subscription = (endpoint: string) => ({
    id: `sub-${endpoint.split('/').pop()}`,
    userId: 'user-1',
    endpoint,
    p256dh: 'p256dh-key',
    auth: 'auth-secret',
  });
  const payload = { title: 'Test', body: 'Message' };

  beforeEach(() => {
    sendNotification.mockReset().mockResolvedValue(undefined);
    assertSafe.mockReset().mockResolvedValue(undefined);
    prisma = {
      pushSubscription: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    config = {
      get: jest.fn((key: string) => {
        if (key === 'VAPID_PUBLIC_KEY') return vapid.publicKey;
        if (key === 'VAPID_PRIVATE_KEY') return vapid.privateKey;
        return 'mailto:ops@example.com';
      }),
    };
    runner = new FakeTransactionRunner(prisma);
    service = new WebPushService(
      prisma as never,
      config as unknown as ConfigService,
      runner as never,
    );
    jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);
    jest
      .spyOn((service as any).logger, 'log')
      .mockImplementation(() => undefined);
  });

  it('runs safely in no-op mode if no subscriptions exist', async () => {
    service.onModuleInit();
    const count = await service.sendToUser('user-1', ROLE.USER, payload);
    expect(count).toBe(0);
    expect(prisma.pushSubscription.findMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', role: ROLE.USER },
    });
  });

  it('does nothing when VAPID keys are not configured', async () => {
    config.get.mockReturnValue(undefined);
    service.onModuleInit();

    expect(await service.sendToUser('user-1', ROLE.USER, payload)).toBe(0);
    expect(prisma.pushSubscription.findMany).not.toHaveBeenCalled();
  });

  describe('sending', () => {
    beforeEach(() => {
      service.onModuleInit();
    });

    it('checks the endpoint before each send and sends with a timeout and the address-checking agent', async () => {
      prisma.pushSubscription.findMany.mockResolvedValue([
        subscription('https://push.example.com/a'),
      ]);

      const delivered = await service.sendToUser('user-1', ROLE.USER, payload);

      expect(delivered).toBe(1);
      expect(assertSafe).toHaveBeenCalledWith('https://push.example.com/a');
      expect(sendNotification).toHaveBeenCalledTimes(1);
      const options = sendNotification.mock.calls[0][2];
      expect(options.timeout).toBe(PUSH_REQUEST_TIMEOUT_MS);
      expect(options.agent).toBeDefined();
      expect(options.agent).toBe((service as any).agent);
    });

    it('never contacts an endpoint that fails the safety check, and removes it', async () => {
      prisma.pushSubscription.findMany.mockResolvedValue([
        subscription('http://169.254.169.254/latest'),
        subscription('https://push.example.com/ok'),
      ]);
      assertSafe.mockImplementation((endpoint: string) =>
        endpoint.includes('169.254')
          ? Promise.reject(new UnsafePushEndpointError('blocked'))
          : Promise.resolve(),
      );

      const delivered = await service.sendToUser('user-1', ROLE.USER, payload);

      expect(delivered).toBe(1);
      expect(sendNotification).toHaveBeenCalledTimes(1);
      expect(sendNotification.mock.calls[0][0].endpoint).toBe(
        'https://push.example.com/ok',
      );
      expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({
        where: { endpoint: { in: ['http://169.254.169.254/latest'] } },
      });
    });

    it('removes a subscription whose address check fails at connect time', async () => {
      prisma.pushSubscription.findMany.mockResolvedValue([
        subscription('https://rebinder.example.com/x'),
      ]);
      sendNotification.mockRejectedValue(
        new UnsafePushEndpointError('Endpoint resolves to a blocked address'),
      );

      expect(await service.sendToUser('user-1', ROLE.USER, payload)).toBe(0);
      expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({
        where: { endpoint: { in: ['https://rebinder.example.com/x'] } },
      });
    });

    it('keeps the subscription when the host merely failed to resolve (a DNS outage)', async () => {
      prisma.pushSubscription.findMany.mockResolvedValue([
        subscription('https://push.example.com/a'),
      ]);
      assertSafe.mockRejectedValue(
        new UnsafePushEndpointError('Endpoint host did not resolve', true),
      );

      expect(await service.sendToUser('user-1', ROLE.USER, payload)).toBe(0);
      expect(sendNotification).not.toHaveBeenCalled();
      expect(prisma.pushSubscription.deleteMany).not.toHaveBeenCalled();
    });

    it('removes subscriptions the push service reports as gone', async () => {
      prisma.pushSubscription.findMany.mockResolvedValue([
        subscription('https://push.example.com/gone'),
      ]);
      sendNotification.mockRejectedValue(
        Object.assign(new Error('gone'), { statusCode: 410 }),
      );

      expect(await service.sendToUser('user-1', ROLE.USER, payload)).toBe(0);
      expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({
        where: { endpoint: { in: ['https://push.example.com/gone'] } },
      });
    });

    it('announces push.delivery_failed for each pruned subscription, in the pruning transaction', async () => {
      prisma.pushSubscription.findMany.mockResolvedValue([
        subscription('https://push.example.com/gone'),
      ]);
      sendNotification.mockRejectedValue(
        Object.assign(new Error('gone'), { statusCode: 410 }),
      );

      await service.sendToUser('user-1', ROLE.USER, payload);

      expect(runner.runs).toEqual(['web-push.prune']);
      expect(runner.published).toEqual([
        {
          type: 'push.delivery_failed',
          aggregate: { type: 'push_subscription', id: 'sub-gone' },
          actor: { type: 'system' },
          payload: {
            userId: 'user-1',
            subscriptionId: 'sub-gone',
            statusCode: 410,
            reason: 'GONE',
          },
        },
      ]);
    });

    it('says UNSAFE_ENDPOINT, with no status code, for an endpoint that failed the safety check', async () => {
      prisma.pushSubscription.findMany.mockResolvedValue([
        subscription('http://169.254.169.254/latest'),
      ]);
      assertSafe.mockRejectedValue(new UnsafePushEndpointError('blocked'));

      await service.sendToUser('user-1', ROLE.USER, payload);

      expect(runner.published[0].payload).toEqual({
        userId: 'user-1',
        subscriptionId: 'sub-latest',
        reason: 'UNSAFE_ENDPOINT',
      });
    });

    it('announces nothing when the delete removed nothing, and a failed prune never fails the send', async () => {
      prisma.pushSubscription.findMany.mockResolvedValue([
        subscription('https://push.example.com/gone'),
      ]);
      sendNotification.mockRejectedValue(
        Object.assign(new Error('gone'), { statusCode: 404 }),
      );
      prisma.pushSubscription.deleteMany.mockResolvedValue({ count: 0 });
      await service.sendToUser('user-1', ROLE.USER, payload);
      expect(runner.published).toEqual([]);

      runner.discardOnRollback = true;
      prisma.pushSubscription.deleteMany.mockRejectedValue(
        new Error('db down'),
      );
      await expect(
        service.sendToUser('user-1', ROLE.USER, payload),
      ).resolves.toBe(0);
      expect(runner.published).toEqual([]);
    });

    it('keeps the subscription on a timeout or other delivery failure', async () => {
      prisma.pushSubscription.findMany.mockResolvedValue([
        subscription('https://push.example.com/slow'),
      ]);
      sendNotification.mockRejectedValue(new Error('socket timeout'));

      expect(await service.sendToUser('user-1', ROLE.USER, payload)).toBe(0);
      expect(prisma.pushSubscription.deleteMany).not.toHaveBeenCalled();
    });
  });
});
