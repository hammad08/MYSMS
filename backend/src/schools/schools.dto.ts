import { Type } from 'class-transformer';
import { IsBoolean, IsDefined, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { trimmed } from '../staff/dto.helpers';
import { AdminCreateDto } from '../staff/staff.dto';
import { PaginationQuery } from '../common/http/pagination';

export class SchoolCreateDto {
  @trimmed() @IsString() @IsNotEmpty() @MaxLength(150) name!: string;
  @IsOptional() @IsIn(['en', 'ur']) default_language?: 'en' | 'ur';
  @IsDefined() @ValidateNested() @Type(() => AdminCreateDto) first_admin!: AdminCreateDto;
}

export class SchoolUpdateDto {
  @IsOptional() @trimmed() @IsString() @IsNotEmpty() @MaxLength(150) name?: string;
  @IsOptional() @IsIn(['en', 'ur']) default_language?: 'en' | 'ur';
  @IsOptional() @IsBoolean() is_active?: boolean;
}

export class SchoolListQuery extends PaginationQuery {}
