import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ROLE } from '@prisma/client';
import { GetUser } from '@api/common/decorators/get-user.decorator';
import { Message } from '@api/common/decorators/message.decorator';
import { Roles } from '@api/common/decorators/role.decorator';
import { FulfillmentService } from '../services/fulfillment.service';

@ApiTags('ORDERS')
@Controller('orders')
@Roles(ROLE.USER)
@ApiBearerAuth('JWT-auth')
export class OrderDeliveryController {
  constructor(private readonly fulfillment: FulfillmentService) {}

  @Get(':orderId/delivery')
  @Message('Delivery retrieved successfully')
  @ApiOperation({
    summary:
      'Where the order is on its way to you, and what each store has done',
  })
  forOrder(
    @GetUser('id') userId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.fulfillment.forCustomer(userId, orderId);
  }
}
