import { BadRequestException } from '@nestjs/common';
import { ROLE } from '@prisma/client';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { PushSubscriptionsController } from '../controllers/push-subscriptions.controller';
import { SubscribePushDto } from '../dto/subscribe-push.dto';
import {
  MAX_PUSH_SUBSCRIPTIONS_PER_USER,
  UnsafePushEndpointError,
  assertSafePushEndpoint,
} from '../utils/push-endpoint.util';

jest.mock('../utils/push-endpoint.util', () => ({
  ...jest.requireActual('../utils/push-endpoint.util'),
  assertSafePushEndpoint: jest.fn(),
}));

const assertSafe = assertSafePushEndpoint as jest.Mock;

describe('PushSubscriptionsController', () => {
  let prisma: {
    pushSubscription: {
      findUnique: jest.Mock;
      count: jest.Mock;
      upsert: jest.Mock;
    };
  };
  let webPush: { sendToUser: jest.Mock; getPublicKey: jest.Mock };
  let controller: PushSubscriptionsController;

  const user = { id: 'user-1', role: ROLE.USER } as never;
  const dto = (
    endpoint = 'https://push.example.com/abc',
  ): SubscribePushDto => ({
    endpoint,
    keys: { p256dh: 'p256dh-key', auth: 'auth-secret' },
    userAgent: 'jest',
  });

  beforeEach(() => {
    assertSafe.mockReset().mockResolvedValue(undefined);
    prisma = {
      pushSubscription: {
        findUnique: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
        upsert: jest
          .fn()
          .mockImplementation(({ create }: { create: { endpoint: string } }) =>
            Promise.resolve({
              id: 'sub-1',
              endpoint: create.endpoint,
              createdAt: new Date('2026-12-01T00:00:00Z'),
            }),
          ),
      },
    };
    webPush = {
      sendToUser: jest.fn().mockResolvedValue(3),
      getPublicKey: jest.fn(),
    };
    controller = new PushSubscriptionsController(
      webPush as never,
      prisma as never,
      {} as never,
    );
  });

  describe('subscribe', () => {
    it('saves a safe endpoint', async () => {
      const result = await controller.subscribe(user, dto());

      expect(assertSafe).toHaveBeenCalledWith('https://push.example.com/abc');
      expect(prisma.pushSubscription.upsert).toHaveBeenCalledTimes(1);
      expect(result.endpoint).toBe('https://push.example.com/abc');
    });

    it('rejects an unsafe endpoint with a 400 and writes nothing', async () => {
      assertSafe.mockRejectedValue(
        new UnsafePushEndpointError('Endpoint resolves to a blocked address'),
      );

      await expect(
        controller.subscribe(user, dto('https://internal.example.com/x')),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.pushSubscription.upsert).not.toHaveBeenCalled();
    });

    it('does not leak why an endpoint was refused', async () => {
      assertSafe.mockRejectedValue(
        new UnsafePushEndpointError('Endpoint resolves to a blocked address'),
      );

      await expect(
        controller.subscribe(user, dto('https://internal.example.com/x')),
      ).rejects.toThrow('Push endpoint is not allowed');
    });

    it('lets unexpected errors through instead of hiding them as a 400', async () => {
      assertSafe.mockRejectedValue(new Error('boom'));

      await expect(controller.subscribe(user, dto())).rejects.toThrow('boom');
    });

    it(`refuses a new device once the user has ${MAX_PUSH_SUBSCRIPTIONS_PER_USER}`, async () => {
      prisma.pushSubscription.count.mockResolvedValue(
        MAX_PUSH_SUBSCRIPTIONS_PER_USER,
      );

      await expect(controller.subscribe(user, dto())).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.pushSubscription.upsert).not.toHaveBeenCalled();
    });

    it('accepts a new device just under the cap', async () => {
      prisma.pushSubscription.count.mockResolvedValue(
        MAX_PUSH_SUBSCRIPTIONS_PER_USER - 1,
      );

      await expect(controller.subscribe(user, dto())).resolves.toBeDefined();
    });

    it('lets a user refresh a device they already registered even at the cap', async () => {
      prisma.pushSubscription.findUnique.mockResolvedValue({
        userId: 'user-1',
        role: ROLE.USER,
      });
      prisma.pushSubscription.count.mockResolvedValue(
        MAX_PUSH_SUBSCRIPTIONS_PER_USER,
      );

      await expect(controller.subscribe(user, dto())).resolves.toBeDefined();
      expect(prisma.pushSubscription.count).not.toHaveBeenCalled();
    });

    it('counts a device that belongs to someone else against the cap', async () => {
      prisma.pushSubscription.findUnique.mockResolvedValue({
        userId: 'user-2',
        role: ROLE.USER,
      });
      prisma.pushSubscription.count.mockResolvedValue(
        MAX_PUSH_SUBSCRIPTIONS_PER_USER,
      );

      await expect(controller.subscribe(user, dto())).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('test push', () => {
    it('sends the push but returns only a generic acknowledgement, never the delivered count', async () => {
      const result = await controller.sendTestPush(user);

      expect(webPush.sendToUser).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ requested: true });
      expect(JSON.stringify(result)).not.toMatch(/delivered|\b3\b/);
    });

    it('answers the same whether zero or many devices responded', async () => {
      webPush.sendToUser.mockResolvedValue(0);

      expect(await controller.sendTestPush(user)).toEqual({ requested: true });
    });
  });

  describe('SubscribePushDto validation', () => {
    const check = async (endpoint: unknown) =>
      validate(
        plainToInstance(SubscribePushDto, {
          endpoint,
          keys: { p256dh: 'k', auth: 'a' },
        }),
      );

    it('accepts an https endpoint', async () => {
      expect(await check('https://fcm.googleapis.com/fcm/send/abc')).toEqual(
        [],
      );
    });

    it.each([
      'http://push.example.com/x',
      'ftp://push.example.com/x',
      'https://user:pass@push.example.com/x',
      'https://localhost/x',
      'https://intranet/x',
      'push.example.com/x',
      'https://' + 'a'.repeat(2100) + '.com/x',
    ])('rejects %s', async (endpoint) => {
      expect((await check(endpoint)).length).toBeGreaterThan(0);
    });
  });
});
