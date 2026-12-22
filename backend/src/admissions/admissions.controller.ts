import { Controller, Get, Query } from '@nestjs/common';
import { IsOptional, IsUUID } from 'class-validator';
import { Roles } from '../auth/decorators';
import { ApiError } from '../common/errors/api-error';
import { TenantTx } from '../tenancy/tenant-tx';
import { AdmissionNumberService } from './admission-number.service';

class PreviewQuery {
  /** Academic session whose start year is used; default the current session. */
  @IsOptional() @IsUUID() sessionId?: string;
}

@Controller('settings/admission-numbering')
export class AdmissionsController {
  constructor(private readonly tx: TenantTx, private readonly numbers: AdmissionNumberService) {}

  /** Read only: does not consume the counter. The real number is assigned atomically when the student is created. */
  @Roles('admin') @Get('preview')
  preview(@Query() q: PreviewQuery) {
    return this.tx.run(async (db) => {
      const year = await db.academicYear.findFirst({
        where: q.sessionId ? { id: q.sessionId, deletedAt: null } : { isCurrent: true, deletedAt: null }, select: { startDate: true },
      });
      if (!year) {
        if (q.sessionId) throw ApiError.notFound('Academic session not found');
        throw ApiError.conflict('There is no current academic session; create one first');
      }
      return this.numbers.preview(db, year.startDate.getUTCFullYear());
    });
  }
}
