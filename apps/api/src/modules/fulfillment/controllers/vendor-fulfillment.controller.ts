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
import { HandoverQueryDto } from '../dto/fulfillment.dto';
import { FulfillmentService } from '../services/fulfillment.service';

@ApiTags('VENDOR - FULFILLMENT')
@Controller('vendors/fulfillment/handovers')
@Roles(ROLE.VENDOR)
@ApiBearerAuth('JWT-auth')
export class VendorFulfillmentController {
  constructor(private readonly fulfillment: FulfillmentService) {}

  @Get()
  @Message('Handovers retrieved successfully')
  @ApiOperation({
    summary: 'The items you owe the hub, with deadlines',
    description:
      'One entry per paid order that includes your products, nearest deadline first.',
  })
  list(@GetVendor('id') vendorId: string, @Query() query: HandoverQueryDto) {
    return this.fulfillment.listForVendor(vendorId, query.status);
  }

  @Post(':id/hand-over')
  @Message('Handover recorded; the hub will check the items in')
  @Audit({
    action: 'HANDOVER_HANDED_OVER',
    entity: 'ParcelHandover',
    entityId: 'id',
  })
  @ApiOperation({ summary: 'Say the items are at the hub' })
  handOver(
    @GetVendor('id') vendorId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.fulfillment.vendorHandOver(vendorId, id);
  }
}
