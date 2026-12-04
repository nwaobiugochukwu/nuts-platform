import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { CacheService } from '@api/infrastructure/cache/cache.service';
import { PlatformConfigProvider } from '@api/common/providers/platform-config.provider';
import {
  PLATFORM_CONFIG_CACHE_KEY,
  PLATFORM_CONFIG_CACHE_TTL_SECONDS,
  PLATFORM_CONFIG_ROW_KEY,
} from '@api/common/constants/platform-config.constants';
import {
  PlatformConfigResponseDto,
  UpdatePlatformConfigDto,
} from '../dto/admin-platform-config.dto';
import { auditDetails } from '@api/modules/audit/utils/audit-details.util';

type ConfigSwitches = Omit<PlatformConfigResponseDto, 'updatedAt'>;

/** What the platform does when it has never been configured, or cannot read its configuration at all. */
const SAFE_DEFAULTS: ConfigSwitches = {
  maintenanceMode: false,
  maintenanceMessage: null,
  announcement: null,
  allowRegistrations: true,
  allowVendorRegistrations: true,
};

const asBoolean = (value: unknown, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback;

const asMessage = (value: unknown): string | null =>
  typeof value === 'string' ? value : null;

/** Turns whatever is stored (database JSON or a cached copy) into a complete, well-typed config. */
function toConfig(raw: unknown, updatedAt: Date): PlatformConfigResponseDto {
  const stored = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const message =
    asMessage(stored['maintenanceMessage']) ??
    asMessage(stored['announcement']);
  return {
    maintenanceMode: asBoolean(
      stored['maintenanceMode'],
      SAFE_DEFAULTS.maintenanceMode,
    ),
    maintenanceMessage: message,
    announcement: message,
    allowRegistrations: asBoolean(
      stored['allowRegistrations'],
      SAFE_DEFAULTS.allowRegistrations,
    ),
    allowVendorRegistrations: asBoolean(
      stored['allowVendorRegistrations'],
      SAFE_DEFAULTS.allowVendorRegistrations,
    ),
    updatedAt,
  };
}

function toDate(value: unknown): Date {
  const date =
    value instanceof Date
      ? value
      : typeof value === 'string' || typeof value === 'number'
        ? new Date(value)
        : new Date(NaN);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

/**
 * The platform switches (maintenance mode, registrations). The database is the source of truth; Redis
 * only caches it for speed, so an expired or flushed cache is re-read from the database and a switch
 * can never silently reset. If the database itself cannot be read, the last value this process saw is
 * used, and if there is none yet, the safe defaults (platform open) are used.
 */
@Injectable()
export class PlatformService implements PlatformConfigProvider {
  private readonly logger = new Logger(PlatformService.name);
  private lastKnown: PlatformConfigResponseDto | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly transactions: TransactionRunnerService,
  ) {}

  async getPlatformConfig(): Promise<PlatformConfigResponseDto> {
    const cached = await this.readCache();
    if (cached) {
      this.lastKnown = cached;
      return cached;
    }

    try {
      const row = await this.prisma.platformConfig.findUnique({
        where: { key: PLATFORM_CONFIG_ROW_KEY },
      });
      const config = row
        ? toConfig(row.value, row.updatedAt)
        : toConfig({}, new Date(0));
      await this.writeCache(config);
      this.lastKnown = config;
      return config;
    } catch (error) {
      this.logger.warn(
        `Platform config could not be read from the database; using ${
          this.lastKnown ? 'the last known value' : 'the safe defaults'
        }: ${error instanceof Error ? error.message : String(error)}`,
      );
      return this.lastKnown ?? toConfig({}, new Date(0));
    }
  }

  async updatePlatformConfig(
    dto: UpdatePlatformConfigDto,
    adminId?: string,
  ): Promise<PlatformConfigResponseDto> {
    const current = await this.getPlatformConfig();

    const maintenanceMessage =
      dto.maintenanceMessage !== undefined
        ? dto.maintenanceMessage
        : dto.announcement !== undefined
          ? dto.announcement
          : current.maintenanceMessage;
    const switches: Prisma.InputJsonObject = {
      maintenanceMode: dto.maintenanceMode ?? current.maintenanceMode,
      maintenanceMessage,
      announcement: maintenanceMessage,
      allowRegistrations: dto.allowRegistrations ?? current.allowRegistrations,
      allowVendorRegistrations:
        dto.allowVendorRegistrations ?? current.allowVendorRegistrations,
    };

    // The database first: if this fails the switch did not change, and the admin is told.
    // The saved switches and `platform.config_changed` (names of what changed, never values) commit together.
    const changed = (
      Object.keys(switches) as Array<keyof ConfigSwitches>
    ).filter((key) => switches[key] !== current[key]);
    const row = await this.transactions.run(
      async (ctx) => {
        const saved = await ctx.tx.platformConfig.upsert({
          where: { key: PLATFORM_CONFIG_ROW_KEY },
          create: {
            key: PLATFORM_CONFIG_ROW_KEY,
            value: switches,
            updatedByAdminId: adminId ?? null,
          },
          update: {
            value: switches,
            updatedByAdminId: adminId ?? null,
          },
        });
        await ctx.publish({
          type: 'platform.config_changed',
          aggregate: { type: 'platform', id: PLATFORM_CONFIG_ROW_KEY },
          actor: adminId ? { type: 'admin', id: adminId } : { type: 'system' },
          payload: {
            key: PLATFORM_CONFIG_ROW_KEY,
            ...(adminId ? { updatedBy: adminId } : {}),
            changed,
          },
        });
        return saved;
      },
      { name: 'platform.update-config' },
    );

    const updated = toConfig(switches, row.updatedAt);
    await this.writeCache(updated);
    this.lastKnown = updated;

    auditDetails({
      payload: {
        previous: current,
        updated,
      },
    });

    return updated;
  }

  async getSystemOverview(): Promise<{
    usersCount: number;
    vendorsCount: number;
    productsCount: number;
    ordersCount: number;
  }> {
    const [usersCount, vendorsCount, productsCount, ordersCount] =
      await Promise.all([
        this.prisma.user.count(),
        this.prisma.vendor.count(),
        this.prisma.product.count({ where: { isDeleted: false } }),
        this.prisma.order.count(),
      ]);

    return { usersCount, vendorsCount, productsCount, ordersCount };
  }

  private async readCache(): Promise<PlatformConfigResponseDto | undefined> {
    try {
      const cached = await this.cache.get<Record<string, unknown>>(
        PLATFORM_CONFIG_CACHE_KEY,
      );
      return cached ? toConfig(cached, toDate(cached['updatedAt'])) : undefined;
    } catch {
      return undefined;
    }
  }

  private async writeCache(config: PlatformConfigResponseDto): Promise<void> {
    try {
      await this.cache.set(
        PLATFORM_CONFIG_CACHE_KEY,
        config,
        PLATFORM_CONFIG_CACHE_TTL_SECONDS,
      );
    } catch {
      // A cache that cannot be written only costs a database read next time.
    }
  }
}
