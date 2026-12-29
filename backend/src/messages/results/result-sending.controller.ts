import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Roles } from '../../auth/decorators';
import { RequireCanSend, SendsNow } from '../../staff/can-send.guard';
import { ResultPreviewDto, ResultSendDto } from './result-sending.dto';
import { ResultSendingService } from './result-sending.service';

/** Admins, and teachers whom an admin allowed to send results, for their own sections. Unlocking a sent term stays with the admins. */
@Roles('admin', 'teacher')
@RequireCanSend('results')
@Controller('messages/results')
export class ResultSendingController {
  constructor(private readonly s: ResultSendingService) {}

  @Post('preview') @HttpCode(200) preview(@Body() b: ResultPreviewDto) { return this.s.preview(b); }
  @SendsNow() @Post('send') @HttpCode(202) send(@Body() b: ResultSendDto) { return this.s.send(b); }
}
