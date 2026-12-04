import { PlatformService } from '../services/platform.service';
import { captureAudit } from '@api/modules/audit/audit-testing-spec';
import {
  PLATFORM_CONFIG_CACHE_KEY,
  PLATFORM_CONFIG_CACHE_TTL_SECONDS,
  PLATFORM_CONFIG_ROW_KEY,
} from '@api/common/constants/platform-config.constants';

import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
describe('PlatformService', () => {
  let service: PlatformService;
  let mockPrisma: any;
  let mockCache: any;
  let runner: FakeTransactionRunner;
  let dbRow: { value: unknown; updatedAt: Date } | null;

  beforeEach(() => {
    dbRow = null;
    mockPrisma = {
      user: { count: jest.fn().mockResolvedValue(100) },
      vendor: { count: jest.fn().mockResolvedValue(20) },
      product: { count: jest.fn().mockResolvedValue(500) },
      order: { count: jest.fn().mockResolvedValue(150) },
      platformConfig: {
        findUnique: jest.fn().mockImplementation(() => Promise.resolve(dbRow)),
        upsert: jest.fn().mockImplementation(({ create }: any) => {
          dbRow = { value: create.value, updatedAt: new Date('2026-12-01') };
          return Promise.resolve(dbRow);
        }),
      },
    };

    mockCache = {
      get: jest.fn().mockResolvedValue(undefined),
      set: jest.fn().mockResolvedValue(undefined),
    };

    runner = new FakeTransactionRunner(mockPrisma);
    service = new PlatformService(mockPrisma, mockCache, runner as never);
    jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);
  });

  describe('platform.config_changed', () => {
    it('is published in the transaction that saves the switches, naming only what changed', async () => {
      await service.updatePlatformConfig({ maintenanceMode: true }, 'admin-1');

      expect(runner.runs).toEqual(['platform.update-config']);
      expect(runner.published).toEqual([
        {
          type: 'platform.config_changed',
          aggregate: { type: 'platform', id: PLATFORM_CONFIG_ROW_KEY },
          actor: { type: 'admin', id: 'admin-1' },
          payload: {
            key: PLATFORM_CONFIG_ROW_KEY,
            updatedBy: 'admin-1',
            changed: ['maintenanceMode'],
          },
        },
      ]);
    });

    it('publishes nothing when the save fails', async () => {
      runner.discardOnRollback = true;
      mockPrisma.platformConfig.upsert.mockRejectedValue(new Error('db down'));

      await expect(
        service.updatePlatformConfig({ maintenanceMode: true }),
      ).rejects.toThrow('db down');
      expect(runner.published).toEqual([]);
    });
  });

  describe('reading the platform config', () => {
    it('returns the safe defaults when nothing was ever configured', async () => {
      const config = await service.getPlatformConfig();

      expect(config.maintenanceMode).toBe(false);
      expect(config.allowRegistrations).toBe(true);
      expect(config.allowVendorRegistrations).toBe(true);
    });

    it('reads the database on a cache miss and caches it with a short freshness hint, not 24 hours', async () => {
      dbRow = {
        value: {
          maintenanceMode: true,
          maintenanceMessage: 'Back soon',
          allowRegistrations: false,
          allowVendorRegistrations: true,
        },
        updatedAt: new Date('2026-11-30'),
      };

      const config = await service.getPlatformConfig();

      expect(mockPrisma.platformConfig.findUnique).toHaveBeenCalledWith({
        where: { key: PLATFORM_CONFIG_ROW_KEY },
      });
      expect(config.maintenanceMode).toBe(true);
      expect(config.maintenanceMessage).toBe('Back soon');
      expect(config.allowRegistrations).toBe(false);
      expect(mockCache.set).toHaveBeenCalledWith(
        PLATFORM_CONFIG_CACHE_KEY,
        expect.objectContaining({ maintenanceMode: true }),
        PLATFORM_CONFIG_CACHE_TTL_SECONDS,
      );
      expect(PLATFORM_CONFIG_CACHE_TTL_SECONDS).toBeLessThan(3600);
    });

    it('never resets a switch when the cache is flushed or expires', async () => {
      await service.updatePlatformConfig({ maintenanceMode: true });
      // Redis is flushed: the next read finds nothing in the cache.
      mockCache.get.mockResolvedValue(undefined);

      const config = await service.getPlatformConfig();

      expect(config.maintenanceMode).toBe(true);
    });

    it('does not touch the database when the cache has the value', async () => {
      mockCache.get.mockResolvedValue({
        maintenanceMode: true,
        maintenanceMessage: null,
        allowRegistrations: true,
        allowVendorRegistrations: true,
        updatedAt: '2026-12-01T00:00:00.000Z',
      });

      const config = await service.getPlatformConfig();

      expect(config.maintenanceMode).toBe(true);
      expect(config.updatedAt).toBeInstanceOf(Date);
      expect(mockPrisma.platformConfig.findUnique).not.toHaveBeenCalled();
    });

    it('reads an older cached copy that used the announcement field', async () => {
      mockCache.get.mockResolvedValue({
        maintenanceMode: true,
        announcement: 'Old banner',
        allowRegistrations: true,
        allowVendorRegistrations: true,
        updatedAt: '2026-12-01T00:00:00.000Z',
      });

      const config = await service.getPlatformConfig();

      expect(config.maintenanceMessage).toBe('Old banner');
      expect(config.announcement).toBe('Old banner');
    });

    it('fills missing or malformed stored fields with the safe defaults', async () => {
      dbRow = {
        value: { maintenanceMode: 'yes', allowRegistrations: 5 },
        updatedAt: new Date('2026-11-30'),
      };

      const config = await service.getPlatformConfig();

      expect(config.maintenanceMode).toBe(false);
      expect(config.allowRegistrations).toBe(true);
      expect(config.allowVendorRegistrations).toBe(true);
    });
  });

  describe('when the database cannot be read', () => {
    it('uses the last known value, not the defaults', async () => {
      await service.updatePlatformConfig({
        maintenanceMode: true,
        allowRegistrations: false,
      });
      mockCache.get.mockResolvedValue(undefined);
      mockPrisma.platformConfig.findUnique.mockRejectedValue(
        new Error('connection refused'),
      );

      const config = await service.getPlatformConfig();

      expect(config.maintenanceMode).toBe(true);
      expect(config.allowRegistrations).toBe(false);
    });

    it('falls back to the safe defaults (platform open) when nothing is known yet', async () => {
      mockPrisma.platformConfig.findUnique.mockRejectedValue(
        new Error('connection refused'),
      );

      const config = await service.getPlatformConfig();

      expect(config.maintenanceMode).toBe(false);
      expect(config.allowRegistrations).toBe(true);
      expect(config.allowVendorRegistrations).toBe(true);
    });

    it('does not cache a fallback value', async () => {
      mockPrisma.platformConfig.findUnique.mockRejectedValue(
        new Error('connection refused'),
      );

      await service.getPlatformConfig();

      expect(mockCache.set).not.toHaveBeenCalled();
    });

    it('keeps working when the cache also throws', async () => {
      await service.updatePlatformConfig({ maintenanceMode: true });
      mockCache.get.mockRejectedValue(new Error('redis down'));
      mockPrisma.platformConfig.findUnique.mockRejectedValue(
        new Error('connection refused'),
      );

      await expect(service.getPlatformConfig()).resolves.toMatchObject({
        maintenanceMode: true,
      });
    });
  });

  describe('updating the platform config', () => {
    it('writes the database first, then refreshes the cache, and records who did it', async () => {
      const order: string[] = [];
      mockPrisma.platformConfig.upsert.mockImplementation(({ create }: any) => {
        order.push('db');
        dbRow = { value: create.value, updatedAt: new Date('2026-12-01') };
        return Promise.resolve(dbRow);
      });
      mockCache.set.mockImplementation(() => {
        order.push('cache');
        return Promise.resolve();
      });

      const updated = await service.updatePlatformConfig(
        { maintenanceMode: true, maintenanceMessage: 'Upgrading' },
        'admin_1',
      );

      expect(order.indexOf('db')).toBeLessThan(order.lastIndexOf('cache'));
      expect(mockPrisma.platformConfig.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { key: PLATFORM_CONFIG_ROW_KEY },
          create: expect.objectContaining({ updatedByAdminId: 'admin_1' }),
          update: expect.objectContaining({ updatedByAdminId: 'admin_1' }),
        }),
      );
      expect(updated.maintenanceMode).toBe(true);
      expect(updated.maintenanceMessage).toBe('Upgrading');
      expect(updated.announcement).toBe('Upgrading');
    });

    it('does not change the cache or the last known value when the database write fails', async () => {
      await service.updatePlatformConfig({ maintenanceMode: false });
      mockCache.set.mockClear();
      mockPrisma.platformConfig.upsert.mockRejectedValue(
        new Error('connection refused'),
      );

      await expect(
        service.updatePlatformConfig({ maintenanceMode: true }),
      ).rejects.toThrow('connection refused');

      // The read before the write may refill the cache with the unchanged value; the new value never gets in.
      expect(mockCache.set).not.toHaveBeenCalledWith(
        PLATFORM_CONFIG_CACHE_KEY,
        expect.objectContaining({ maintenanceMode: true }),
        expect.anything(),
      );
      mockCache.get.mockResolvedValue(undefined);
      mockPrisma.platformConfig.findUnique.mockRejectedValue(
        new Error('connection refused'),
      );
      await expect(service.getPlatformConfig()).resolves.toMatchObject({
        maintenanceMode: false,
      });
    });

    it('keeps the fields the request did not mention', async () => {
      await service.updatePlatformConfig({ allowRegistrations: false });

      const updated = await service.updatePlatformConfig({
        maintenanceMode: true,
      });

      expect(updated.allowRegistrations).toBe(false);
      expect(updated.allowVendorRegistrations).toBe(true);
      expect(updated.maintenanceMode).toBe(true);
    });

    it('still accepts the older announcement field as the maintenance message', async () => {
      const updated = await service.updatePlatformConfig({
        announcement: 'Maintenance in progress',
      });

      expect(updated.maintenanceMessage).toBe('Maintenance in progress');
    });

    it('writes an audit entry with the previous and updated values', async () => {
      const { result: updated, details: configDetails } = await captureAudit(
        () =>
          service.updatePlatformConfig({
            maintenanceMode: true,
            announcement: 'Maintenance in progress',
          }),
      );

      expect(updated.maintenanceMode).toBe(true);
      expect(updated.announcement).toBe('Maintenance in progress');
      expect(configDetails?.payload).toHaveProperty('previous');
      expect(configDetails?.payload).toHaveProperty('updated');
    });
  });

  describe('getSystemOverview()', () => {
    it('returns platform overview metrics', async () => {
      const overview = await service.getSystemOverview();

      expect(overview.usersCount).toBe(100);
      expect(overview.vendorsCount).toBe(20);
      expect(overview.productsCount).toBe(500);
      expect(overview.ordersCount).toBe(150);
    });
  });
});
