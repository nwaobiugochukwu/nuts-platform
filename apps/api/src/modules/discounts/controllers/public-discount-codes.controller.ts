import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Message } from '@api/common/decorators/message.decorator';
import { GetUser } from '@api/common/decorators/get-user.decorator';
import { OptionalAuth } from '@api/common/decorators/optional-auth.decorator';
import { PublicPromotionsService } from '../services/public-promotions.service';
import {
  ProductDealsQueryDto,
  PublicPlatformPromoDto,
  PublicProductDealDto,
} from '../dto/public-discount.dto';

@ApiTags('DISCOUNTS')
@Controller('public/discounts')
export class PublicDiscountCodesController {
  constructor(private readonly promotions: PublicPromotionsService) {}

  @Get('campaigns')
  @OptionalAuth()
  // Per viewer (first-order and used offers differ), so never in a shared cache.
  @Header('Cache-Control', 'private, max-age=30')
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

  @Get('product-deals')
  @OptionalAuth()
  @Header(
    'Cache-Control',
    // Per-customer: first-order and already-used offers are filtered per viewer, so a
    // shared cache must never serve one customer's answer to another.
    'private, max-age=60',
  )
  @ApiOperation({
    summary:
      'The deals on one or many products: the best offer now and the one nearest to unlocking, plus every offer with include=vouchers',
    description:
      'One route for the product page (one id, include=vouchers) and for every list and shelf (up to 100 ids, best offer only). The result is keyed by product id.',
  })
  @Message('Product deals retrieved successfully')
  getProductDeals(
    @Query() query: ProductDealsQueryDto,
    @GetUser('id') userId?: string,
  ): Promise<Record<string, PublicProductDealDto>> {
    return this.promotions.getProductDeals(query.productIds, userId, {
      includeVouchers: query.include === 'vouchers',
    });
  }
}
