import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { AdminCacheController } from './admin-cache.controller';

describe('AdminCacheController', () => {
  const routes = () =>
    Object.getOwnPropertyNames(AdminCacheController.prototype)
      .filter((name) => name !== 'constructor')
      .map((name) => {
        const handler = (AdminCacheController.prototype as any)[name];
        return {
          name,
          method: Reflect.getMetadata(METHOD_METADATA, handler) as
            | RequestMethod
            | undefined,
          path: Reflect.getMetadata(PATH_METADATA, handler) as
            | string
            | undefined,
        };
      });

  it('has no GET route that changes state (only the read-only stats)', () => {
    const gets = routes().filter((r) => r.method === RequestMethod.GET);

    expect(gets.map((r) => r.path)).toEqual(['stats']);
  });

  it('no longer exposes the legacy flush endpoint', () => {
    expect(routes().map((r) => r.name)).not.toContain('flush');
    expect(routes().map((r) => r.path)).not.toContain('flush');
  });

  it('invalidate-all deletes cache entries through the safe method and reports the count', async () => {
    const cacheService = {
      invalidateAllCaches: jest.fn().mockResolvedValue(7),
      clear: jest.fn(),
    };
    const controller = new AdminCacheController(cacheService as never);

    const result = await controller.invalidateAll();

    expect(cacheService.invalidateAllCaches).toHaveBeenCalledTimes(1);
    expect(cacheService.clear).not.toHaveBeenCalled();
    expect(result).toEqual({
      message: 'All platform caches invalidated successfully',
      removedKeys: 7,
    });
  });
});
