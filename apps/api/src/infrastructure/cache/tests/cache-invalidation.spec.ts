import { EventEmitter } from 'events';
import type Redis from 'ioredis';
import { CacheService } from '../cache.service';
import { CACHE_INVALIDATION_CHANNEL } from '../cache-invalidation.util';
import type { RedlockService } from '../redlock.service';

/** One Redis shared by several "processes": a key store plus working pub/sub. */
class SharedRedis {
  readonly store = new Map<string, string>();
  private readonly subscribers = new Set<
    EventEmitter & { channels: Set<string> }
  >();

  /** A connection for one process. */
  connect(): Redis {
    return {
      get: (key: string) => Promise.resolve(this.store.get(key) ?? null),
      set: (key: string, value: string) => {
        this.store.set(key, value);
        return Promise.resolve('OK');
      },
      del: (...keys: string[]) => {
        for (const key of keys) this.store.delete(key);
        return Promise.resolve(keys.length);
      },
      scan: () => Promise.resolve(['0', [...this.store.keys()]]),
      publish: (channel: string, message: string) => {
        for (const sub of this.subscribers) {
          if (sub.channels.has(channel)) sub.emit('message', channel, message);
        }
        return Promise.resolve(this.subscribers.size);
      },
      duplicate: () => {
        const sub = Object.assign(new EventEmitter(), {
          channels: new Set<string>(),
          subscribe: (channel: string) => {
            sub.channels.add(channel);
            this.subscribers.add(sub);
            return Promise.resolve(1);
          },
          unsubscribe: (channel: string) => {
            sub.channels.delete(channel);
            return Promise.resolve(1);
          },
          quit: () => {
            this.subscribers.delete(sub);
            return Promise.resolve('OK');
          },
        });
        return sub;
      },
    } as unknown as Redis;
  }
}

describe('cross-process L1 invalidation', () => {
  let shared: SharedRedis;
  let a: CacheService;
  let b: CacheService;

  beforeEach(async () => {
    shared = new SharedRedis();
    const redlock = {} as RedlockService;
    a = new CacheService(shared.connect(), redlock);
    b = new CacheService(shared.connect(), redlock);
    await a.onModuleInit();
    await b.onModuleInit();
  });

  afterEach(async () => {
    await a.onModuleDestroy();
    await b.onModuleDestroy();
  });

  it("drops the other process's local copy when a key is deleted", async () => {
    await b.set('product:details:1', { name: 'old' });
    expect(await b.get('product:details:1')).toEqual({ name: 'old' });

    // Process A changes the data and clears the entry. B still holds its own local copy, which
    // would be served for up to 5 seconds, unless it is told.
    await a.del('product:details:1');
    // The shared copy is gone, so a fresh read now finds nothing instead of the old value.
    expect(await b.get('product:details:1')).toBeUndefined();
  });

  it('drops local copies that match a pattern', async () => {
    await b.set('products:list:page1', [1]);
    await b.set('category:tree', { roots: [] });

    await a.delByPattern('products:list:*');

    expect(await b.get('products:list:page1')).toBeUndefined();
    // Only the matching entries go.
    expect(await b.get('category:tree')).toEqual({ roots: [] });
  });

  it('drops everything locally when the whole cache is cleared', async () => {
    await b.set('product:details:2', { n: 2 });

    await a.invalidateAllCaches();

    expect(await b.get('product:details:2')).toBeUndefined();
  });

  it('does not clear the process that made the change twice or fail on its own message', async () => {
    await a.set('product:details:3', { n: 3 });

    await a.del('product:details:3');

    expect(await a.get('product:details:3')).toBeUndefined();
  });

  it('sends a very large delete as "clear everything" rather than a huge message', async () => {
    await b.set('product:details:keep', { n: 1 });
    const published: string[] = [];
    const redis = shared.connect();
    const original = redis.publish.bind(redis);
    redis.publish = (channel: string | Buffer, message: string | Buffer) => {
      published.push(String(message));
      return original(channel, message);
    };
    const c = new CacheService(redis, {} as RedlockService);

    await c.delMany(
      Array.from({ length: 500 }, (_, i) => `product:details:${i}`),
    );

    expect(JSON.parse(published[0])).toMatchObject({ all: true });
    expect(CACHE_INVALIDATION_CHANNEL).toBe('nuts:cache:invalidate');
  });

  it('keeps working when Redis cannot publish', async () => {
    const broken = shared.connect();
    broken.publish = () => Promise.reject(new Error('down'));
    const c = new CacheService(broken, {} as RedlockService);

    await expect(c.del('product:details:9')).resolves.toBeUndefined();
  });
});
