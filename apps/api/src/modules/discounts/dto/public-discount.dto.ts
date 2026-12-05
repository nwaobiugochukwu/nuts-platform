import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DiscountCodeScope, DiscountCodeType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsUUID,
} from 'class-validator';

export class PublicPlatformPromoDto {
  @ApiProperty({ description: 'Discount code ID', example: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'Coupon code', example: 'SAVE10' })
  code!: string;

  @ApiPropertyOptional({
    description: 'Campaign description',
    example: '10% off for all shoppers',
  })
  description?: string | null;

  @ApiProperty({ enum: DiscountCodeType, example: DiscountCodeType.PERCENTAGE })
  type!: DiscountCodeType;

  @ApiProperty({
    description: 'Value (percentage or fixed amount in NGN)',
    example: 10,
  })
  value!: number;

  @ApiPropertyOptional({
    description: 'Max discount cap in NGN',
    example: 25000,
  })
  maxDiscountAmount?: number | null;

  @ApiProperty({ description: 'Minimum spend required', example: 50000 })
  minOrderAmount!: number;

  @ApiPropertyOptional({
    description: 'Campaign scheduled start date and time',
    example: '2026-11-20T00:00:00.000Z',
  })
  startsAt?: Date | null;

  @ApiPropertyOptional({
    description: 'Expiration date',
    example: '2026-12-31T23:59:59.000Z',
  })
  expiresAt?: Date | null;

  @ApiPropertyOptional({
    description: 'Whether this promo is exclusively for first-time buyers',
    example: true,
  })
  isFirstOrderOnly?: boolean;

  @ApiPropertyOptional({
    description:
      'True when the offer applies automatically (no code to enter or claim).',
  })
  autoApply?: boolean;

  @ApiPropertyOptional({
    description:
      'True when the signed-in customer has already used this offer the maximum number of times allowed per customer. It is still listed, but cannot be claimed or used again.',
  })
  usedByYou?: boolean;
}

export class ProductVoucherSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'TECH15' })
  code!: string;

  @ApiPropertyOptional()
  description?: string | null;

  @ApiProperty({ enum: DiscountCodeType })
  type!: DiscountCodeType;

  @ApiProperty({ example: 15 })
  value!: number;

  @ApiProperty({ enum: DiscountCodeScope })
  scope!: DiscountCodeScope;

  @ApiProperty({ example: 30000 })
  minOrderAmount!: number;

  @ApiPropertyOptional({ example: 20000 })
  maxDiscountAmount?: number | null;

  @ApiProperty({
    description: 'Estimated savings on single quantity of base price in NGN',
    example: 27750,
  })
  estimatedSavings!: number;

  @ApiPropertyOptional()
  expiresAt?: Date | null;

  @ApiPropertyOptional({
    description: 'Calculated deal price for this item if voucher is applied',
    example: 45000,
  })
  dealPrice?: number;

  @ApiPropertyOptional({
    description:
      'Whether this product alone satisfies the voucher minimum order spend',
    example: true,
  })
  isApplicable?: boolean;

  @ApiPropertyOptional({
    description:
      'Amount needed to reach the minimum order requirement for this voucher',
    example: 0,
  })
  minOrderShortfall?: number;

  @ApiPropertyOptional({
    description: 'Whether this voucher is exclusively for first-time shoppers',
    example: false,
  })
  isFirstOrderOnly?: boolean;

  @ApiPropertyOptional({
    description:
      'True when the offer applies automatically at checkout (no code to enter or claim).',
  })
  autoApply?: boolean;

  @ApiPropertyOptional({
    description:
      'True when the signed-in customer has already used this voucher the maximum number of times allowed per customer.',
  })
  usedByYou?: boolean;

  @ApiPropertyOptional({
    description: 'Minimum number of eligible items required ("buy 3+").',
    nullable: true,
  })
  minQuantity?: number | null;
}

export class PublicProductDealDto {
  @ApiProperty({ example: 'uuid' })
  productId!: string;

  @ApiPropertyOptional({
    type: ProductVoucherSummaryDto,
    description:
      'Single highest-saving voucher immediately applicable to this product alone',
  })
  bestDiscount?: (ProductVoucherSummaryDto & { dealPrice: number }) | null;

  @ApiPropertyOptional({
    type: ProductVoucherSummaryDto,
    description:
      'Best conditional or unlockable voucher that applies when reaching minimum order spend',
  })
  unlockableDiscount?:
    | (ProductVoucherSummaryDto & {
        minOrderAmount: number;
        minOrderShortfall: number;
      })
    | null;

  @ApiPropertyOptional({
    type: [ProductVoucherSummaryDto],
    description:
      'Every applicable offer, used-up ones last. Present only when the request asked for `include=vouchers`.',
  })
  allVouchers?: ProductVoucherSummaryDto[];
}

/** Accepts `a,b,c` and the repeated form `?productIds=a&productIds=b` alike. */
const toIdList = ({ value }: { value: unknown }): unknown => {
  const parts: unknown[] = Array.isArray(value)
    ? (value as unknown[])
    : [value];
  return parts.flatMap((part) =>
    typeof part === 'string'
      ? part
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean)
      : [part],
  );
};

/**
 * The query of `GET /public/discounts/product-deals`: the products to price (a card list asks for
 * up to a hundred, the product page for one) and whether to include every offer on each.
 */
export class ProductDealsQueryDto {
  @ApiProperty({
    type: String,
    description: 'Comma-separated product IDs (1 to 100)',
    example:
      '1625d433-56d9-4443-80df-a4a6d7999b05,2f6a2b5e-0c6b-4d3b-9d0e-3a1d6c5b7e11',
  })
  @Transform(toIdList)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('4', { each: true })
  productIds!: string[];

  @ApiPropertyOptional({
    enum: ['vouchers'],
    description:
      'Add `vouchers` to also return every offer on each product (the product page). Without it each product carries only its best and nearest-to-unlock offer (cards and shelves).',
  })
  @IsOptional()
  @IsIn(['vouchers'])
  include?: 'vouchers';
}
