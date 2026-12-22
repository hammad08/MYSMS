import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { ApplyPresetDto, GradingUpdateDto } from './grading.dto';
import { GradingService } from './grading.service';

/** Admin only (openapi x-roles). Teachers never see or change grading. */
@Controller('grading')
export class GradingController {
  constructor(private readonly s: GradingService) {}

  @Roles('admin') @Get() get() { return this.s.get(); }
  @Roles('admin') @Put() put(@Body() b: GradingUpdateDto) { return this.s.put(b); }
  @Roles('admin') @Post('apply-preset') @HttpCode(200) apply(@Body() b: ApplyPresetDto) { return this.s.applyPreset(b); }
  @Roles('admin') @Get('presets') presets() { return this.s.presets(); }
}
