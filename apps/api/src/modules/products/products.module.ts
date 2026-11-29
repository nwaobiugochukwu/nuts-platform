import { InventoryConsumer } from './consumers/inventory.consumer';
import { LowStockConsumer } from './consumers/low-stock.consumer';
import { Module } from '@nestjs/common';
import { PrismaModule } from '@api/infrastructure/database/prisma.module';
import { RedisModule } from '@api/infrastructure/cache/redis.module';
import { SearchModule } from '@api/modules/search/search.module';
import { NotificationsModule } from '@api/modules/notifications/notifications.module';
import { RabbitMQModule } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.module';
import { ProductController } from './controllers/product.controller';
import { DiscoverController } from './controllers/discover.controller';
import { AdminProductsController } from './controllers/admin-products.controller';
import { VendorProductsController } from './controllers/vendor-products.controller';
import { AdminProductVariantsController } from './controllers/admin-product-variants.controller';
import { VendorProductVariantsController } from './controllers/vendor-product-variants.controller';
import { ProductCatalogService } from './services/product-catalog.service';
import { ProductCategoryResolverService } from './services/product-category-resolver.service';
import { ProductsService } from './services/products.service';
import { ProductVariantsService } from './services/product-variants.service';
import { LowStockJob } from './jobs/low-stock.job';

@Module({
  imports: [
    PrismaModule,
    RedisModule,
    SearchModule,
    NotificationsModule,
    RabbitMQModule,
  ],
  controllers: [
    ProductController,
    DiscoverController,
    AdminProductsController,
    VendorProductsController,
    AdminProductVariantsController,
    VendorProductVariantsController,
  ],
  providers: [
    ProductsService,
    ProductCatalogService,
    ProductCategoryResolverService,
    ProductVariantsService,
    LowStockJob,
    InventoryConsumer,
    LowStockConsumer,
  ],
  exports: [
    ProductsService,
    ProductCatalogService,
    ProductCategoryResolverService,
    ProductVariantsService,
  ],
})
export class ProductsModule {}
