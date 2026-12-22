import { Body, Controller, Get, Put, Query, Req, UsePipes } from '@nestjs/common';
import { GradingService } from './grading.service';
import { GradingScaleUpdateDto, ScalesQuery } from './grading.dto';
import { CurrentUser, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/auth.types';
import { createValidationPipe } from '../auth/validation';

@Controller()
@Roles('admin', 'teacher')
@UsePipes(createValidationPipe())
export class GradingController {
  constructor(private readonly svc: GradingService) {}

  @Get('grading/scales')
  list(@Query() q: ScalesQuery) { return this.svc.list(q); }

  /** Audited inside the service (before/after bands). */
  @Put('grading/scales') @Roles('admin')
  put(@Body() b: GradingScaleUpdateDto, @CurrentUser() user: AuthUser, @Req() req: any) {
    const h = req.headers?.['x-device-id'];
    return this.svc.put(b, user, { ip: req.ip, deviceId: Array.isArray(h) ? h[0] : h });
  }
}
