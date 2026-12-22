import { Body, Controller, Get, Put, Query, Req, UsePipes } from '@nestjs/common';
import { ExamsService } from './exams.service';
import { ConfigQuery, ConfigUpdateDto, MarksBulkDto, MarksQuery } from './exams.dto';
import { CurrentUser, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/auth.types';
import { createValidationPipe } from '../auth/validation';
import { Audited } from '../audit/audited.decorator';

@Controller()
@Roles('admin', 'teacher')
@UsePipes(createValidationPipe())
export class ExamsController {
  constructor(private readonly svc: ExamsService) {}

  @Get('exams/config')
  getConfig(@Query() q: ConfigQuery) { return this.svc.getConfig(q); }

  @Put('exams/config') @Roles('admin') @Audited('exam_config.set', 'exam_config')
  putConfig(@Query() q: ConfigQuery, @Body() b: ConfigUpdateDto) { return this.svc.putConfig(q, b); }

  @Get('marks')
  getMarks(@Query() q: MarksQuery, @CurrentUser() user: AuthUser) { return this.svc.getMarks(q, user); }

  /** Audited inside the service (counts + per-row old/new), so no @Audited here. */
  @Put('marks/bulk')
  putBulk(@Body() b: MarksBulkDto, @CurrentUser() user: AuthUser, @Req() req: any) {
    const h = req.headers?.['x-device-id'];
    return this.svc.bulkUpsert(b, user, { ip: req.ip, deviceId: Array.isArray(h) ? h[0] : h });
  }
}
