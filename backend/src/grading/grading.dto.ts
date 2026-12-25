import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';

const PCT = /^\d{1,3}(\.\d{1,2})?$/;

export class GradeBandDto {
  @IsString() @IsNotEmpty() @MaxLength(10) grade!: string;
  @IsString() @Matches(PCT, { message: 'min_pct must be a decimal string with at most 2 decimals' }) min_pct!: string;
  @IsString() @Matches(PCT, { message: 'max_pct must be a decimal string with at most 2 decimals' }) max_pct!: string;
  @IsBoolean() is_fail!: boolean;
}

export class GradingUpdateDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) name?: string;
  @IsInt() @IsIn([33, 40, 50]) pass_mark!: number;
  @IsOptional() @IsObject() base?: Record<string, unknown>;
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => GradeBandDto) bands!: GradeBandDto[];
}

export class ApplyPresetDto {
  @IsOptional() @IsObject() base?: Record<string, unknown>;
  @IsInt() @IsIn([33, 40, 50]) pass_mark!: number;
}
