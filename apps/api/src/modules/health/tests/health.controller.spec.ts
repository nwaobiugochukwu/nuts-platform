import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from '../controllers/health.controller';

describe('HealthController readiness', () => {
  const build = (opts: {
    db?: boolean;
    redis?: 'PONG' | 'error';
    broker?: boolean | null;
  }) => {
    const prisma = {
      $queryRaw: jest
        .fn()
        .mockImplementation(() =>
          opts.db === false
            ? Promise.reject(new Error('db down'))
            : Promise.resolve([1]),
        ),
    };
    const redis = {
      ping: jest
        .fn()
        .mockImplementation(() =>
          opts.redis === 'error'
            ? Promise.reject(new Error('redis down'))
            : Promise.resolve('PONG'),
        ),
    };
    const rabbitmq =
      opts.broker === null
        ? undefined
        : { isAvailable: () => opts.broker !== false };
    const controller = new HealthController(
      prisma as never,
      redis as never,
      undefined,
      rabbitmq as never,
    );
    jest
      .spyOn((controller as any).logger, 'error')
      .mockImplementation(() => undefined);
    return controller;
  };

  it('is ready when the database and Redis answer', async () => {
    const result = await build({}).readiness();
    expect(result).toMatchObject({ status: 'ok', broker: 'connected' });
  });

  it('stays ready while the broker is down (the outbox holds events)', async () => {
    const result = await build({ broker: false }).readiness();
    expect(result).toMatchObject({ status: 'ok', broker: 'disconnected' });
  });

  it('is not ready when the database is down', async () => {
    await expect(build({ db: false }).readiness()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('is not ready when Redis is down', async () => {
    await expect(build({ redis: 'error' }).readiness()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
