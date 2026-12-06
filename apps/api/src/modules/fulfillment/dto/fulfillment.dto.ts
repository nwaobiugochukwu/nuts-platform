import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { StoreDropOffStatus } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class DropOffQueryDto {
  @ApiPropertyOptional({ enum: StoreDropOffStatus })
  @IsOptional()
  @IsEnum(StoreDropOffStatus)
  status?: StoreDropOffStatus;
}

export class CheckInDropOffDto {
  @ApiProperty({ enum: ['ACCEPTED', 'REJECTED'] })
  @IsIn(['ACCEPTED', 'REJECTED'])
  result!: 'ACCEPTED' | 'REJECTED';

  @ApiPropertyOptional({
    description:
      'Required when the items are rejected: what is wrong with them.',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class DeliveriesQueryDto {
  @ApiProperty({ enum: ['READY_TO_PACK', 'PACKED', 'OUT_FOR_DELIVERY'] })
  @IsIn(['READY_TO_PACK', 'PACKED', 'OUT_FOR_DELIVERY'])
  status!: 'READY_TO_PACK' | 'PACKED' | 'OUT_FOR_DELIVERY';
}
