import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AdminScope } from '@prisma/client';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateAdminStaffDto {
  @ApiProperty({ example: 'staff.ops@nuts.dev' })
  @IsEmail()
  @IsNotEmpty()
  email!: string;

  @ApiProperty({ example: 'P@ssword123!', minLength: 8 })
  @IsString()
  @MinLength(8)
  password!: string;

  @ApiPropertyOptional({ example: 'Ada' })
  @IsString()
  @IsOptional()
  firstName?: string;

  @ApiPropertyOptional({ example: 'Lovelace' })
  @IsString()
  @IsOptional()
  lastName?: string;

  @ApiPropertyOptional({
    enum: AdminScope,
    default: AdminScope.FULL,
    description:
      'NUTS_HOUSE limits the account to NUTS House console (check in, pack, send out). FULL is every admin screen.',
  })
  @IsEnum(AdminScope)
  @IsOptional()
  scope?: AdminScope;
}

export class UpdateAdminStaffScopeDto {
  @ApiProperty({ enum: AdminScope })
  @IsEnum(AdminScope)
  scope!: AdminScope;
}

export class UpdateAdminStaffStatusDto {
  @ApiProperty({ example: false })
  @IsBoolean()
  isActive!: boolean;
}

export class QueryAdminStaffDto {
  @ApiPropertyOptional({ example: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  page?: number = 1;

  @ApiPropertyOptional({ example: 20, default: 20 })
  @IsOptional()
  @Type(() => Number)
  limit?: number = 20;

  @ApiPropertyOptional({ example: 'ops' })
  @IsOptional()
  @IsString()
  search?: string;
}

export class AdminStaffResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty()
  role!: string;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ enum: AdminScope })
  scope!: AdminScope;

  @ApiPropertyOptional()
  firstName?: string | null;

  @ApiPropertyOptional()
  lastName?: string | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}
