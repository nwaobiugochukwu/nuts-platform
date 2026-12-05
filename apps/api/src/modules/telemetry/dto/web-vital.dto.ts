import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNumber, IsString, Max, MaxLength, Min } from 'class-validator';

/** The browser measurements the storefront reports, from the browser's own performance API. */
export const WEB_VITAL_METRICS = ['LCP', 'FCP', 'INP', 'TTFB', 'CLS'] as const;
export type WebVitalMetric = (typeof WEB_VITAL_METRICS)[number];

/** The screens a measurement can be filed under. Anything else is "other", so the label set stays small. */
export const WEB_VITAL_ROUTES = [
  'home',
  'product',
  'category',
  'search',
  'discover',
  'cart',
  'checkout',
  'wishlist',
  'vendor',
  'order',
  'order-success',
  'account',
  'wallet',
  'vouchers',
  'review',
  'notifications',
  'auth',
  'admin',
  'other',
] as const;
export type WebVitalRoute = (typeof WEB_VITAL_ROUTES)[number];

export class WebVitalDto {
  @ApiProperty({ enum: WEB_VITAL_METRICS, example: 'LCP' })
  @IsIn(WEB_VITAL_METRICS)
  metric!: WebVitalMetric;

  @ApiProperty({
    description:
      'Milliseconds for LCP, FCP, INP and TTFB; a unitless score for CLS',
    example: 1840,
  })
  @IsNumber()
  @Min(0)
  @Max(600_000)
  value!: number;

  @ApiProperty({
    description:
      'The first segment of the page address (product, category, cart ...); "home" for the front page',
    example: 'product',
  })
  @IsString()
  @MaxLength(64)
  route!: string;
}
