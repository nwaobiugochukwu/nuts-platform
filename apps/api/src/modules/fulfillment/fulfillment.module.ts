import { Module } from '@nestjs/common';
import { PrismaModule } from '@api/infrastructure/database/prisma.module';
import { OrdersModule } from '@api/modules/orders/orders.module';
import { AdminFulfillmentController } from './controllers/admin-fulfillment.controller';
import { OrderDeliveryController } from './controllers/order-delivery.controller';
import { VendorFulfillmentController } from './controllers/vendor-fulfillment.controller';
import { FulfillmentService } from './services/fulfillment.service';

@Module({
  imports: [PrismaModule, OrdersModule],
  controllers: [
    VendorFulfillmentController,
    AdminFulfillmentController,
    OrderDeliveryController,
  ],
  providers: [FulfillmentService],
  exports: [FulfillmentService],
})
export class FulfillmentModule {}
