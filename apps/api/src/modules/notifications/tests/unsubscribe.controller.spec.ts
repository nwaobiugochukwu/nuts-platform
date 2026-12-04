import { createUnsubscribeToken } from '@api/common/utils/unsubscribe-token.util';
import { UnsubscribeController } from '../controllers/unsubscribe.controller';

describe('UnsubscribeController', () => {
  const secret = 'test-secret';
  const token = createUnsubscribeToken(secret, {
    userId: 'u1',
    category: 'marketingPromos',
  });

  const build = () => {
    const prisma = {
      notificationPreference: { upsert: jest.fn().mockResolvedValue({}) },
    };
    const controller = new UnsubscribeController(
      prisma as never,
      {
        getOrThrow: () => secret,
      } as never,
    );
    const res = {
      status: jest.fn().mockReturnThis(),
      type: jest.fn().mockReturnThis(),
      send: jest.fn().mockReturnThis(),
    };
    return { prisma, controller, res };
  };

  it('GET only shows a confirmation and changes nothing', () => {
    const { prisma, controller, res } = build();
    controller.confirm(token, res as never);
    expect(prisma.notificationPreference.upsert).not.toHaveBeenCalled();
    expect(res.send.mock.calls[0][0]).toContain('<form method="post"');
  });

  it('POST turns promotional email off for the token owner', async () => {
    const { prisma, controller, res } = build();
    await controller.unsubscribe(token, res as never);
    expect(prisma.notificationPreference.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_role: { userId: 'u1', role: 'USER' } },
        update: { marketingPromos: false },
      }),
    );
  });

  it('rejects a forged token with 400 and changes nothing', async () => {
    const { prisma, controller, res } = build();
    await controller.unsubscribe('forged.token', res as never);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(prisma.notificationPreference.upsert).not.toHaveBeenCalled();
  });
});
