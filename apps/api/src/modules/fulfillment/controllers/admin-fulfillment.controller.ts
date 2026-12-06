import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ROLE } from '@prisma/client';
import { Message } from '@api/common/decorators/message.decorator';
import { HubAccess } from '@api/common/decorators/hub-access.decorator';
import { Roles } from '@api/common/decorators/role.decorator';
import { Audit } from '@api/modules/audit/decorators/audit.decorator';
import {
  CheckInDropOffDto,
  DropOffQueryDto,
  DeliverysQueryDto,
} from '../dto/fulfillment.dto';
import { FulfillmentService } from '../services/fulfillment.service';

/** The hub console. Hub staff are admins for now; a narrower hub-staff permission is a follow-up. */
@ApiTags('ADMIN - FULFILLMENT')
@Controller('admin/fulfillment')
@Roles(ROLE.ADMIN)
@HubAccess()
@ApiBearerAuth('JWT-auth')
export class AdminFulfillmentController {
  constructor(private readonly fulfillment: FulfillmentService) {}

  @Get('inbound')
  @Message('Inbound drop-offs retrieved successfully')
  @ApiOperation({
    summary: 'What the hub is waiting for or has to check in',
    description: 'Oldest deadline first. Filter by drop-off status.',
  })
  inbound(@Query() query: DropOffQueryDto) {
    return this.fulfillment.inbound(query.status);
  }

  @Post('drop-offs/:id/check-in')
  @Message('Drop-off checked in')
  @Audit({
    action: 'DROP_OFF_CHECKED_IN',
    entity: 'StoreDropOff',
    entityId: 'id',
  })
  @ApiOperation({ summary: 'Accept or reject the items a vendor handed over' })
  checkIn(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CheckInDropOffDto,
  ) {
    return this.fulfillment.hubCheckIn(id, dto.result, dto.note);
  }

  @Get('deliveries')
  @Message('Deliverys retrieved successfully')
  @ApiOperation({
    summary:
      'Deliverys at a stage of the hub: to pack, to send, or out for delivery',
  })
  deliveries(@Query() query: DeliverysQueryDto) {
    return this.fulfillment.deliveries(query.status);
  }

  @Post('deliveries/:id/pack')
  @Message('Delivery packed')
  @Audit({ action: 'DELIVERY_PACKED', entity: 'Delivery', entityId: 'id' })
  @ApiOperation({ summary: 'Mark a delivery packed' })
  pack(@Param('id', ParseUUIDPipe) id: string) {
    return this.fulfillment.hubStep(id, 'pack');
  }

  @Post('deliveries/:id/dispatch')
  @Message('Delivery sent out for delivery')
  @Audit({ action: 'DELIVERY_DISPATCHED', entity: 'Delivery', entityId: 'id' })
  @ApiOperation({
    summary: 'Send a packed delivery out; the order becomes shipped',
  })
  dispatch(@Param('id', ParseUUIDPipe) id: string) {
    return this.fulfillment.hubStep(id, 'dispatch');
  }

  @Post('deliveries/:id/deliver')
  @Message('Delivery delivered')
  @Audit({ action: 'DELIVERY_DELIVERED', entity: 'Delivery', entityId: 'id' })
  @ApiOperation({
    summary:
      'Mark a delivery delivered; the order becomes delivered and vendors are settled',
    description:
      'Proof of delivery (code and photo) replaces this manual step in a later phase.',
  })
  deliver(@Param('id', ParseUUIDPipe) id: string) {
    return this.fulfillment.hubStep(id, 'deliver');
  }
}
