import { Type } from 'class-transformer';
import { Allow, ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';

export class ScalesQuery {
  @IsOptional() @IsUUID() session?: string;
}

export class GradeBandDto {
  @IsString() @MaxLength(10) grade!: string;
  /** parsed with decimal.js in validateBands */
  @Allow() min_percent!: unknown;
  @Allow() max_percent!: unknown;
  @IsOptional() @IsString() @MaxLength(100) remark?: string;
  @IsOptional() @IsBoolean() is_fail?: boolean;
}

export class GradingScaleUpdateDto {
  /** present = update that scale; absent = create a new scale (needs session_id) */
  @IsOptional() @IsUUID() id?: string;
  @IsOptional() @IsUUID() session_id?: string;
  @IsString() @MaxLength(100) name!: string;
  @IsOptional() @IsBoolean() is_active?: boolean;
  @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => GradeBandDto)
  bands!: GradeBandDto[];
  /** Needed to change a scale that result snapshots already reference: creates a new scale instead. */
  @IsOptional() @IsBoolean() new_version?: boolean;
}
