// Test helper (the name ends in "spec.ts" so the build excludes it; it has no ".spec." so Jest does
// not run it). It compiles a root module with Nest's real injector, replacing only the providers
// that would open a connection (database, Redis, broker, Temporal, mail, Cloudinary) with stubs.
// Every other provider is the real class, so a missing provider or a bad import fails here.
import { REDIS_CLIENT } from '@api/infrastructure/cache/redis.constants';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { CloudinaryService } from '@api/infrastructure/storage/cloudinary.service';
import { WorkflowClientService } from '@api/infrastructure/workflows/workflow-client.service';
import type { DynamicModule, Type } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';

/** A Redis client stand-in: any method is a resolved no-op. */
function redisStub(): unknown {
  const methods = new Map<string, jest.Mock>();
  return new Proxy(
    { status: 'ready', on: jest.fn(), duplicate: jest.fn() },
    {
      get(target, property: string) {
        if (property in target)
          return (target as Record<string, unknown>)[property];
        if (property === 'then') return undefined;
        if (!methods.has(property)) {
          methods.set(property, jest.fn().mockResolvedValue(null));
        }
        return methods.get(property);
      },
    },
  );
}

export async function compileRoot(
  root: Type<unknown> | DynamicModule,
): Promise<TestingModule> {
  return Test.createTestingModule({ imports: [root] })
    .overrideProvider(PrismaService)
    .useValue({})
    .overrideProvider(REDIS_CLIENT)
    .useValue(redisStub())
    .overrideProvider(RabbitMQService)
    .useValue({
      consume: jest.fn().mockResolvedValue(undefined),
      publish: jest.fn().mockResolvedValue(undefined),
      isAvailable: jest.fn().mockReturnValue(false),
      getQueueStats: jest.fn().mockResolvedValue([]),
      setDeadLetterListener: jest.fn(),
    })
    .overrideProvider(WorkflowClientService)
    .useValue({})
    .overrideProvider('EMAIL_PROVIDER')
    .useValue({ send: jest.fn() })
    .overrideProvider(CloudinaryService)
    .useValue({})
    .compile();
}
