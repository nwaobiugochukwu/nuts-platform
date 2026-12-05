import { Module } from '@nestjs/common';
import { PrismaModule } from '@api/infrastructure/database/prisma.module';
import { OrdersModule } from '@api/modules/orders/orders.module';
import { AdminFulfillmentController } from './controllers/admin-fulfillment.controller';
import { OrderParcelController } from './controllers/order-parcel.controller';
import { VendorFulfillmentController } from './controllers/vendor-fulfillment.controller';
import { FulfillmentService } from './services/fulfillment.service';

@Module({
  imports: [PrismaModule, OrdersModule],
  controllers: [
    VendorFulfillmentController,
    AdminFulfillmentController,
    OrderParcelController,
  ],
  providers: [FulfillmentService],
  exports: [FulfillmentService],
})
export class FulfillmentModule {}
