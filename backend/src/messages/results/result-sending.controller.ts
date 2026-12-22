import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Roles } from '../../auth/decorators';
import { ResultPreviewDto, ResultSendDto } from './result-sending.dto';
import { ResultSendingService } from './result-sending.service';

/** Results are sent by admins only; a teacher's can_send covers diary and notices. */
@Roles('admin')
@Controller('messages/results')
export class ResultSendingController {
  constructor(private readonly s: ResultSendingService) {}

  @Post('preview') @HttpCode(200) preview(@Body() b: ResultPreviewDto) { return this.s.preview(b); }
  @Post('send') @HttpCode(202) send(@Body() b: ResultSendDto) { return this.s.send(b); }
}
