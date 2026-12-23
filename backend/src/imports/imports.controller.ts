import { Body, Controller, Get, Header, HttpCode, Param, Post, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Roles } from '../auth/decorators';
import { uuidParam } from '../staff/dto.helpers';
import { ImportCommitDto } from './imports.dto';
import { ImportsService, UploadedExcel } from './imports.service';

const MAX_BYTES = 5 * 1024 * 1024;

/** Students from an Excel file: download the template, preview the filled file, then import what the preview showed. */
@Roles('admin')
@Controller('students')
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Get('import-template') @Header('Cache-Control', 'no-store')
  async template() {
    const data = await this.imports.template();
    return new StreamableFile(data, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', disposition: 'attachment; filename="students-template.xlsx"', length: data.length });
  }

  /** The file stays in memory and is never written to disk. */
  @Post('import/preview') @HttpCode(200) @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_BYTES, files: 1, fields: 5 } }))
  preview(@UploadedFile() file?: UploadedExcel) { return this.imports.preview(file); }

  @Post('import/commit') @HttpCode(200)
  commit(@Body() dto: ImportCommitDto) { return this.imports.commit(dto); }

  @Get('import/jobs/:id')
  job(@Param('id', uuidParam()) id: string) { return this.imports.job(id); }

  @Get('import/jobs/:id/errors.csv')
  async errors(@Param('id', uuidParam()) id: string) {
    return new StreamableFile(Buffer.from(await this.imports.errorsCsv(id)), { type: 'text/csv; charset=utf-8', disposition: 'attachment; filename="import-errors.csv"' });
  }
}
