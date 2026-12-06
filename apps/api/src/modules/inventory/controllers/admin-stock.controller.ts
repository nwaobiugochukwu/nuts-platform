import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ROLE } from '@prisma/client';
import { Message } from '@api/common/decorators/message.decorator';
import { NutsHouseAccess } from '@api/common/decorators/nuts-house-access.decorator';
import { Roles } from '@api/common/decorators/role.decorator';
import { StockHistoryQueryDto, StockListQueryDto } from '../dto/stock-view.dto';
import { StockViewService } from '../services/stock-view.service';

/** NUTS House's view of everyone's stock. Open to NUTS House staff as well as full admins. */
@ApiTags('ADMIN - STOCK')
@Controller('admin/stock')
@Roles(ROLE.ADMIN)
@NutsHouseAccess()
@ApiBearerAuth('JWT-auth')
export class AdminStockController {
  constructor(private readonly stock: StockViewService) {}

  @Get()
  @Message('Stock retrieved successfully')
  @ApiOperation({
    summary:
      'Stock of every product: at NUTS House, with the vendor, and in total',
  })
  list(@Query() query: StockListQueryDto) {
    return this.stock.list(query);
  }

  @Get('history')
  @Message('Stock history retrieved successfully')
  @ApiOperation({
    summary:
      'Every change to one product’s stock, newest first, with the reason',
  })
  history(@Query() query: StockHistoryQueryDto) {
    return this.stock.history(query);
  }
}
