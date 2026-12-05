import { Module } from '@nestjs/common';
import { PrismaModule } from '@api/infrastructure/database/prisma.module';
import { ProductAffinityService } from './services/product-affinity.service';

/** The "bought together" table and its rebuild. A module of its own so the workflows process can run the hourly rebuild without loading the recommendation layer. */
@Module({
  imports: [PrismaModule],
  providers: [ProductAffinityService],
  exports: [ProductAffinityService],
})
export class ProductAffinityModule {}
