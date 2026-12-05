import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HandoverStatus } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class HandoverQueryDto {
  @ApiPropertyOptional({ enum: HandoverStatus })
  @IsOptional()
  @IsEnum(HandoverStatus)
  status?: HandoverStatus;
}

export class CheckInHandoverDto {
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

export class ParcelsQueryDto {
  @ApiProperty({ enum: ['READY_TO_PACK', 'PACKED', 'OUT_FOR_DELIVERY'] })
  @IsIn(['READY_TO_PACK', 'PACKED', 'OUT_FOR_DELIVERY'])
  status!: 'READY_TO_PACK' | 'PACKED' | 'OUT_FOR_DELIVERY';
}
