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
import { Roles } from '@api/common/decorators/role.decorator';
import { Audit } from '@api/modules/audit/decorators/audit.decorator';
import {
  CheckInHandoverDto,
  HandoverQueryDto,
  ParcelsQueryDto,
} from '../dto/fulfillment.dto';
import { FulfillmentService } from '../services/fulfillment.service';

/** The hub console. Hub staff are admins for now; a narrower hub-staff permission is a follow-up. */
@ApiTags('ADMIN - FULFILLMENT')
@Controller('admin/fulfillment')
@Roles(ROLE.ADMIN)
@ApiBearerAuth('JWT-auth')
export class AdminFulfillmentController {
  constructor(private readonly fulfillment: FulfillmentService) {}

  @Get('inbound')
  @Message('Inbound handovers retrieved successfully')
  @ApiOperation({
    summary: 'What the hub is waiting for or has to check in',
    description: 'Oldest deadline first. Filter by handover status.',
  })
  inbound(@Query() query: HandoverQueryDto) {
    return this.fulfillment.inbound(query.status);
  }

  @Post('handovers/:id/check-in')
  @Message('Handover checked in')
  @Audit({
    action: 'HANDOVER_CHECKED_IN',
    entity: 'ParcelHandover',
    entityId: 'id',
  })
  @ApiOperation({ summary: 'Accept or reject the items a vendor handed over' })
  checkIn(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CheckInHandoverDto,
  ) {
    return this.fulfillment.hubCheckIn(id, dto.result, dto.note);
  }

  @Get('parcels')
  @Message('Parcels retrieved successfully')
  @ApiOperation({
    summary:
      'Parcels at a stage of the hub: to pack, to send, or out for delivery',
  })
  parcels(@Query() query: ParcelsQueryDto) {
    return this.fulfillment.parcels(query.status);
  }

  @Post('parcels/:id/pack')
  @Message('Parcel packed')
  @Audit({ action: 'PARCEL_PACKED', entity: 'Parcel', entityId: 'id' })
  @ApiOperation({ summary: 'Mark a parcel packed' })
  pack(@Param('id', ParseUUIDPipe) id: string) {
    return this.fulfillment.hubStep(id, 'pack');
  }

  @Post('parcels/:id/dispatch')
  @Message('Parcel sent out for delivery')
  @Audit({ action: 'PARCEL_DISPATCHED', entity: 'Parcel', entityId: 'id' })
  @ApiOperation({
    summary: 'Send a packed parcel out; the order becomes shipped',
  })
  dispatch(@Param('id', ParseUUIDPipe) id: string) {
    return this.fulfillment.hubStep(id, 'dispatch');
  }

  @Post('parcels/:id/deliver')
  @Message('Parcel delivered')
  @Audit({ action: 'PARCEL_DELIVERED', entity: 'Parcel', entityId: 'id' })
  @ApiOperation({
    summary:
      'Mark a parcel delivered; the order becomes delivered and vendors are settled',
    description:
      'Proof of delivery (code and photo) replaces this manual step in a later phase.',
  })
  deliver(@Param('id', ParseUUIDPipe) id: string) {
    return this.fulfillment.hubStep(id, 'deliver');
  }
}
