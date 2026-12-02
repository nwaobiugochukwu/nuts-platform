import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class PushSubscriptionKeysDto {
  @ApiProperty({ description: 'Client public P256DH key' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  p256dh!: string;

  @ApiProperty({ description: 'Client authentication secret' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  auth!: string;
}

export class SubscribePushDto {
  @ApiProperty({
    description:
      'Browser push service endpoint URL (https only; checked again before every send)',
  })
  @IsUrl({
    protocols: ['https'],
    require_protocol: true,
    require_tld: true,
    disallow_auth: true,
  })
  @IsNotEmpty()
  @MaxLength(2048)
  endpoint!: string;

  @ApiProperty({
    description: 'Cryptographic keys for payload encryption',
    type: PushSubscriptionKeysDto,
  })
  @IsObject()
  @ValidateNested()
  @Type(() => PushSubscriptionKeysDto)
  keys!: PushSubscriptionKeysDto;

  @ApiPropertyOptional({ description: 'Browser or device user-agent string' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  userAgent?: string;
}
