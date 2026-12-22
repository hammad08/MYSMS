import { Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { MaxMarksQuery, MaxMarksUpdateDto, PublishDto, TermsQuery, UnpublishDto } from './exams.dto';
import { ExamsService } from './exams.service';
import { PublicationService } from './publication.service';

@Controller('exams')
export class ExamsController {
  constructor(private readonly s: ExamsService, private readonly pub: PublicationService) {}

  @Roles('admin', 'teacher') @Get('terms') terms(@Query() q: TermsQuery) { return this.s.termStatus(q.sectionId); }
  @Roles('admin', 'teacher') @Get('max-marks') maxMarks(@Query() q: MaxMarksQuery) { return this.s.getMaxMarks(q.classId, q.term); }
  @Roles('admin') @Put('max-marks') putMaxMarks(@Body() b: MaxMarksUpdateDto) { return this.s.putMaxMarks(b); }
  @Roles('admin') @Post('publish') @HttpCode(200) publish(@Body() b: PublishDto) { return this.pub.publish(b.section_id, b.term_no); }
  @Roles('admin') @Post('unpublish') @HttpCode(200) unpublish(@Body() b: UnpublishDto) { return this.pub.unpublish(b.section_id, b.term_no, b.reason); }
}
