import { IsISO8601, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PaginationQuery } from '../common/http/pagination';

export class AuditLogQuery extends PaginationQuery {
  @IsOptional() @IsString() @MaxLength(300) entity?: string; // one, or several with commas
  @IsOptional() @IsUUID() actor?: string;
  @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @IsOptional() @IsISO8601({ strict: true }) to?: string;
  /** Super admin only. */
  @IsOptional() @IsUUID() schoolId?: string;
}
