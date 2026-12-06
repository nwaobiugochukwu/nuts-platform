import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class StockListQueryDto {
  @ApiPropertyOptional({ description: 'Part of a product name or SKU' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 25, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class StockHistoryQueryDto {
  @ApiProperty()
  @IsUUID()
  productId!: string;

  @ApiPropertyOptional({
    description:
      'A variant of that product; omit for a product without variants',
  })
  @IsOptional()
  @IsUUID()
  variantId?: string;

  @ApiPropertyOptional({ default: 50, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

/** One sellable thing: a product without variants, or one variant of a product that has them. */
export interface StockRowDto {
  productId: string;
  variantId: string | null;
  name: string;
  variantLabel: string | null;
  sku: string;
  vendor: { id: string; storeName: string };
  /** What a customer can buy: both pools together. */
  total: number;
  /** The part counted at NUTS House. */
  atNutsHouse: number;
  /** The part still with the vendor. */
  withVendor: number;
  lowStockThreshold: number;
  isActive: boolean;
}

export interface StockListDto {
  items: StockRowDto[];
  page: number;
  limit: number;
  /** Products matching, not rows (a product with variants is several rows). */
  totalProducts: number;
}

export interface StockHistoryLineDto {
  id: string;
  createdAt: Date;
  reason: string;
  pool: string;
  /** Positive added stock, negative took it away. */
  adjustment: number;
  /** The total (both pools) before and after this line. */
  oldStock: number;
  newStock: number;
  orderNumber: string | null;
  actorType: string | null;
  note: string;
}
