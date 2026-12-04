import { CategoriesService } from '@api/modules/categories/services/categories.service';
import { PublicPromotionsService } from '@api/modules/discounts/services/public-promotions.service';
import { ProductCatalogService } from '@api/modules/products/services/product-catalog.service';
import { VendorsService } from '@api/modules/vendors/services/vendors.service';
import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';

/**
 * Fills the public caches shortly after the api starts.
 *
 * Right after a deploy or restart every cache is empty, so the first visitors paid
 * 1 to 1.6 seconds for the home page data (measured in development). This runs the same
 * service calls the public routes use, in the background, so those visitors hit a warm
 * cache. It never blocks start-up and a failure only costs the warm-up, never the service.
 *
 * Entries expire (2 to 5 minutes in development, up to an hour in production), so in development
 * it repeats every `CACHE_WARMUP_INTERVAL_SECONDS` (default 90) to keep the public pages warm.
 * Set it to 0 to warm once at start-up only.
 */
@Injectable()
export class CacheWarmupService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(CacheWarmupService.name);
  private timer?: NodeJS.Timeout;
  private interval?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly moduleRef: ModuleRef,
    private readonly config: ConfigService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.config.get<string>('NODE_ENV') === 'test') return;
    if (this.config.get<string>('CACHE_WARMUP_ENABLED', 'true') === 'false') {
      return;
    }
    // Let the server start listening first.
    this.timer = setTimeout(() => void this.warm(), 3_000);
    this.timer.unref();

    const intervalSeconds = Number(
      this.config.get<string>(
        'CACHE_WARMUP_INTERVAL_SECONDS',
        this.config.get<string>('NODE_ENV') === 'development' ? '90' : '0',
      ),
    );
    if (Number.isFinite(intervalSeconds) && intervalSeconds > 0) {
      this.interval = setInterval(
        () => void this.warm(),
        intervalSeconds * 1000,
      );
      this.interval.unref();
    }
  }

  onApplicationShutdown(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.interval) clearInterval(this.interval);
  }

  async warm(): Promise<void> {
    // A slow pass must not overlap the next tick.
    if (this.running) return;
    this.running = true;
    try {
      await this.runWarmSteps();
    } finally {
      this.running = false;
    }
  }

  private async runWarmSteps(): Promise<void> {
    const startedAt = Date.now();
    const categories = this.moduleRef.get(CategoriesService, { strict: false });
    const discounts = this.moduleRef.get(PublicPromotionsService, {
      strict: false,
    });
    const products = this.moduleRef.get(ProductCatalogService, {
      strict: false,
    });
    const vendors = this.moduleRef.get(VendorsService, { strict: false });

    let tree: Awaited<ReturnType<CategoriesService['getTree']>> | undefined;
    const steps: Array<[string, () => Promise<unknown>]> = [
      [
        'categories',
        async () => {
          tree = await categories.getTree(false, false);
        },
      ],
      ['campaigns', () => discounts.getPublicPlatformPromos(undefined)],
      ['featured vendors', () => vendors.findFeaturedPublicVendors(8)],
      ['discover', () => products.findAllPublicCursor({ bypassCache: false })],
      [
        // The category pages open with the first page of every sub-category, asked of the same
        // /discover feed (same filters, so the same cache entries).
        'subcategory shelves',
        async () => {
          const children = (tree ?? [])
            .filter((category) => (category.children?.length ?? 0) > 0)
            .slice(0, 12)
            .flatMap((category) => category.children ?? []);
          await Promise.all(
            children.map((child) =>
              products.findAllPublicCursor({
                categoryId: child.id,
                limit: 12,
                sort: 'newest',
              }),
            ),
          );
        },
      ],
    ];

    let warmed = 0;
    for (const [name, run] of steps) {
      try {
        await run();
        warmed += 1;
      } catch (error) {
        this.logger.warn(
          `Cache warm-up skipped "${name}": ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    this.logger.log(
      `Cache warm-up finished: ${warmed}/${steps.length} in ${Date.now() - startedAt}ms`,
    );
  }
}
