import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ROLE } from '@prisma/client';
import { GetVendor } from '@api/common/decorators/get-vendor.decorator';
import { Message } from '@api/common/decorators/message.decorator';
import { Roles } from '@api/common/decorators/role.decorator';
import { StockHistoryQueryDto, StockListQueryDto } from '../dto/stock-view.dto';
import { StockViewService } from '../services/stock-view.service';

@ApiTags('VENDOR - STOCK')
@Controller('vendors/stock')
@Roles(ROLE.VENDOR)
@ApiBearerAuth('JWT-auth')
export class VendorStockController {
  constructor(private readonly stock: StockViewService) {}

  @Get()
  @Message('Stock retrieved successfully')
  @ApiOperation({
    summary: 'Your stock: how much is at NUTS House and how much is with you',
    description:
      'One row per product, or per variant for products that have variants.',
  })
  list(@GetVendor('id') vendorId: string, @Query() query: StockListQueryDto) {
    return this.stock.list(query, vendorId);
  }

  @Get('history')
  @Message('Stock history retrieved successfully')
  @ApiOperation({
    summary:
      'Every change to one of your products’ stock, newest first, with the reason',
  })
  history(
    @GetVendor('id') vendorId: string,
    @Query() query: StockHistoryQueryDto,
  ) {
    return this.stock.history(query, vendorId);
  }
}
