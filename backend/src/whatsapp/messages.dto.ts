import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../common/http/pagination';

export class MessageListQuery extends PaginationQuery {
  @IsOptional() @IsUUID() batchId?: string;
  @IsOptional() @IsUUID() studentId?: string;
  @IsOptional() @IsIn(['pending', 'sent', 'delivered', 'read', 'failed', 'skipped', 'cancelled']) status?: string;
  @IsOptional() @IsIn(['result', 'notice', 'diary']) kind?: string;
}

export class BatchListQuery extends PaginationQuery {
  @IsOptional() @IsIn(['result', 'notice', 'diary']) kind?: string;
}
