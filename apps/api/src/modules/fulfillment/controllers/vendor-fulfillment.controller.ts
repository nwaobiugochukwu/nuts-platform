import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ROLE } from '@prisma/client';
import { GetVendor } from '@api/common/decorators/get-vendor.decorator';
import { Message } from '@api/common/decorators/message.decorator';
import { Roles } from '@api/common/decorators/role.decorator';
import { Audit } from '@api/modules/audit/decorators/audit.decorator';
import { DropOffQueryDto } from '../dto/fulfillment.dto';
import { FulfillmentService } from '../services/fulfillment.service';

@ApiTags('VENDOR - FULFILLMENT')
@Controller('vendors/fulfillment/drop-offs')
@Roles(ROLE.VENDOR)
@ApiBearerAuth('JWT-auth')
export class VendorFulfillmentController {
  constructor(private readonly fulfillment: FulfillmentService) {}

  @Get()
  @Message('Drop-offs retrieved successfully')
  @ApiOperation({
    summary: 'The items you owe NUTS House, with deadlines',
    description:
      'One entry per paid order that includes your products, nearest deadline first.',
  })
  list(@GetVendor('id') vendorId: string, @Query() query: DropOffQueryDto) {
    return this.fulfillment.listForVendor(vendorId, query.status);
  }

  @Post(':id/drop-off')
  @Message('Drop-off recorded; NUTS House will check the items in')
  @Audit({
    action: 'DROP_OFF_DROPPED_OFF',
    entity: 'StoreDropOff',
    entityId: 'id',
  })
  @ApiOperation({ summary: 'Say the items are at NUTS House' })
  markDroppedOff(
    @GetVendor('id') vendorId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.fulfillment.vendorMarkDroppedOff(vendorId, id);
  }
}
