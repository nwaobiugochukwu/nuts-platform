import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type {} from 'express';
import { ROLE } from '@prisma/client';
import { Roles } from '@api/common/decorators/role.decorator';
import { GetUser } from '@api/common/decorators/get-user.decorator';
import { Message } from '@api/common/decorators/message.decorator';
import {} from '@api/common/utils/request.util';
import { PlatformService } from '../services/platform.service';
import {
  PlatformConfigResponseDto,
  UpdatePlatformConfigDto,
} from '../dto/admin-platform-config.dto';
import { Audit } from '@api/modules/audit/decorators/audit.decorator';

@ApiTags('ADMIN - PLATFORM GOVERNANCE')
@ApiBearerAuth()
@Roles(ROLE.ADMIN)
@Controller('admin/platform')
export class AdminPlatformController {
  constructor(private readonly platformService: PlatformService) {}

  @Get('config')
  @ApiOperation({
    summary: 'Get platform-wide configuration and feature toggles',
  })
  @Message('Platform configuration retrieved successfully')
  async getPlatformConfig(): Promise<PlatformConfigResponseDto> {
    return this.platformService.getPlatformConfig();
  }

  @Audit({ action: 'PLATFORM_CONFIG_UPDATED', entity: 'PlatformConfig' })
  @Patch('config')
  @ApiOperation({
    summary: 'Update platform configuration (maintenance mode, toggles)',
  })
  @Message('Platform configuration updated successfully')
  async updatePlatformConfig(
    @Body() dto: UpdatePlatformConfigDto,
    @GetUser('id') adminId: string,
  ): Promise<PlatformConfigResponseDto> {
    return this.platformService.updatePlatformConfig(dto, adminId);
  }

  @Get('overview')
  @ApiOperation({ summary: 'Get high-level platform system metric counts' })
  @Message('System overview retrieved successfully')
  async getSystemOverview() {
    return this.platformService.getSystemOverview();
  }
}
