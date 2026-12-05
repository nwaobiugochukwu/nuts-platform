// public-store.controller.ts

import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiExtraModels,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';

import { Message } from '@api/common/decorators/message.decorator';
import { Public } from '@api/common/decorators/public.decorator';
import { ApiResponseDto } from '@api/common/dto/api-response.dto';
import { ProductCardDto } from '@api/modules/products/dto/product-card.dto';
import { FeaturedVendorDto, PublicVendorDto } from '../dto/vendor-response.dto';
import { VendorsService } from '../services/vendors.service';
import { VendorFollowsService } from '../services/vendor-follows.service';

const RESERVED_VENDOR_SLUGS = new Set([
  'analytics',
  'products',
  'auth',
  'account',
  'follows',
  'me',
  'featured',
  'wallet',
  'discounts',
  'orders',
  'search',
  'store',
]);

@ApiTags('VENDORS - ACCOUNT')
@ApiExtraModels(ApiResponseDto, FeaturedVendorDto, ProductCardDto)
@Public()
@Controller('vendors')
export class PublicStoreController {
  constructor(
    private readonly vendorsService: VendorsService,
    private readonly vendorFollows: VendorFollowsService,
  ) {}

  /**
   * Public vendor discovery endpoint.
   *
   * Search/category filtering is delegated to the service so the database
   * can perform the filtering instead of loading large intermediate ID lists
   * into Node.js.
   */
  @Get()
  // The same for every shopper, so browsers may reuse it briefly.
  @Header('Cache-Control', 'public, max-age=30, stale-while-revalidate=120')
  @Message('All vendors retrieved successfully')
  @ApiOperation({
    summary: 'Get all public vendors',
    description:
      'Retrieve all active, approved vendor stores. Supports filtering by category and store name.',
  })
  @ApiQuery({
    name: 'categoryId',
    required: false,
    description: 'Filter vendors by category ID',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    description: 'Search vendors by store name',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Maximum number of matching vendors to return (1â€“50)',
  })
  @ApiOkResponse({
    type: ApiResponseDto<PublicVendorDto[]>,
  })
  async findAllVendors(
    @Query('categoryId') categoryId?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
  ): Promise<{
    data: PublicVendorDto[];
    meta: null;
  }> {
    const vendors = await this.vendorsService.findAllPublicVendors(
      categoryId,
      search,
      limit ? Number(limit) : undefined,
    );

    return {
      data: vendors,
      meta: null,
    };
  }

  @Get('featured')
  // The same for every shopper, so browsers may reuse it briefly.
  @Header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
  @Message('Featured public vendors retrieved successfully')
  @ApiOperation({
    summary: 'Get active, approved stores with available products',
    description:
      'Returns a small vendor-discovery set, ordered with verified stores first.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Maximum stores to return (1–12)',
  })
  @ApiOkResponse({
    description: 'Featured stores with two to four available product cards.',
    schema: {
      allOf: [
        { $ref: getSchemaPath(ApiResponseDto) },
        {
          properties: {
            data: {
              type: 'array',
              items: { $ref: getSchemaPath(FeaturedVendorDto) },
            },
          },
        },
      ],
    },
  })
  async findFeaturedVendors(
    @Query('limit') limit?: string,
  ): Promise<FeaturedVendorDto[]> {
    return this.vendorsService.findFeaturedPublicVendors(
      limit ? Number(limit) : 8,
    );
  }

  @Get(':storeSlug/follower-count')
  @Message('Store follower count retrieved successfully')
  @ApiOperation({
    summary: 'Get the public follower count for an active store',
  })
  async followerCount(@Param('storeSlug') storeSlug: string) {
    return this.vendorFollows.publicFollowerCount(storeSlug);
  }

  /**
   * Returns only stores that are currently active and approved.
   */
  @Get(':storeSlug')
  // The same for every shopper, so browsers may reuse it briefly.
  @Header('Cache-Control', 'public, max-age=30, stale-while-revalidate=120')
  @Message('Store profile retrieved successfully')
  @ApiOperation({
    summary: 'Get public store profile by slug',
    description:
      'Retrieve a vendor store profile by its slug. Only returns active, approved stores.',
  })
  @ApiParam({
    name: 'storeSlug',
    description: 'The store slug (e.g., "my-store")',
  })
  @ApiOkResponse({
    type: ApiResponseDto<PublicVendorDto>,
  })
  @ApiNotFoundResponse({
    description: 'Store not found',
  })
  async findStoreBySlug(
    @Param('storeSlug') storeSlug: string,
  ): Promise<PublicVendorDto> {
    if (RESERVED_VENDOR_SLUGS.has(storeSlug.toLowerCase())) {
      throw new NotFoundException('Store not found');
    }
    return this.vendorsService.findStoreBySlug(storeSlug);
  }

  /**
   * Product listing is kept as a separate endpoint because product data
   * can be substantially larger than the vendor profile.
   */
  @Get(':storeSlug/products')
  // The same for every shopper, so browsers may reuse it briefly.
  @Header('Cache-Control', 'public, max-age=30, stale-while-revalidate=120')
  @Message('Store products retrieved successfully')
  @ApiOperation({
    summary: 'Get public store products',
    description: 'Retrieve active products for a vendor store by slug.',
  })
  @ApiParam({
    name: 'storeSlug',
    description: 'The store slug (e.g., "my-store")',
  })
  @ApiOkResponse({
    type: ApiResponseDto<PublicVendorDto>,
    description: 'Store profile with products',
  })
  @ApiNotFoundResponse({
    description: 'Store not found',
  })
  async findStoreProducts(@Param('storeSlug') storeSlug: string) {
    if (RESERVED_VENDOR_SLUGS.has(storeSlug.toLowerCase())) {
      throw new NotFoundException('Store not found');
    }
    return this.vendorsService.findStoreProducts(storeSlug);
  }
}
