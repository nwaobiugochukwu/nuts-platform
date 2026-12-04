import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Message } from '@api/common/decorators/message.decorator';
import { GetUser } from '@api/common/decorators/get-user.decorator';
import { OptionalAuth } from '@api/common/decorators/optional-auth.decorator';
import { PublicPromotionsService } from '../services/public-promotions.service';
import {
  BatchProductDiscountsDto,
  PublicPlatformPromoDto,
  PublicProductDealDto,
} from '../dto/public-discount.dto';

@ApiTags('DISCOUNTS')
@Controller('public/discounts')
export class PublicDiscountCodesController {
  constructor(private readonly promotions: PublicPromotionsService) {}

  @Get('campaigns')
  @OptionalAuth()
  @ApiOperation({
    summary:
      'Get active platform-wide discount campaigns for storefront announcement banner',
  })
  @Message('Active platform promotions retrieved successfully')
  getPlatformPromos(
    @GetUser('id') userId?: string,
  ): Promise<PublicPlatformPromoDto[]> {
    return this.promotions.getPublicPlatformPromos(userId);
  }

  @Get(':productId/available-product-deals-and-vouchers')
  @OptionalAuth()
  @Header(
    'Cache-Control',
    // Per-customer: first-order and already-used offers are filtered per viewer, so a
    // shared cache must never serve one customer's answer to another.
    'private, max-age=60',
  )
  @ApiOperation({
    summary:
      'Get available deals, vouchers and highest-saving discount for a product',
  })
  @ApiParam({
    name: 'productId',
    description: 'Product UUID',
  })
  @Message('Available product deals and vouchers retrieved successfully')
  getProductDeals(
    @Param('productId', ParseUUIDPipe) productId: string,
    @GetUser('id') userId?: string,
  ): Promise<PublicProductDealDto> {
    return this.promotions.getPublicProductDeals(productId, userId);
  }

  @Post('best-value-deal')
  @OptionalAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Fetch the best deal for each of up to 100 products in one request (lists and shelves). For one product with every offer on it, use the available-product-deals-and-vouchers endpoint.',
  })
  @Message('Best value product deals retrieved successfully')
  getDeals(
    @Body() dto: BatchProductDiscountsDto,
    @GetUser('id') userId?: string,
  ) {
    return this.promotions.getBatchProductDeals(dto, userId);
  }
}
