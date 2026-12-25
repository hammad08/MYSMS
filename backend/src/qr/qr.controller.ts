import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { Roles } from '../auth/decorators';
import { uuidParam } from '../staff/dto.helpers';
import { StudentReserveDto } from '../students/students.dto';
import { QrService } from './qr.service';

export class QrVerifyDto { @IsString() @MaxLength(500) token!: string }

export class QrRegenerateDto { @IsOptional() @IsInt() @Min(2) version?: number }

@Controller()
export class QrController {
  constructor(private readonly s: QrService) {}

  @Roles('admin') @Get('students/:id/qr') card(@Param('id', uuidParam()) id: string) { return this.s.card(id); }
  @Roles('admin') @Post('students/:id/qr/regenerate') @HttpCode(200) regenerate(@Param('id', uuidParam()) id: string, @Body() b: QrRegenerateDto) { return this.s.regenerate(id, b?.version); }
  @Roles('admin') @Post('students/reserve') @HttpCode(200) reserve(@Body() b: StudentReserveDto) { return this.s.reserve(b.numbers, b.cards); }
  @Roles('admin', 'teacher') @Get('sections/:id/students') inSection(@Param('id', uuidParam()) id: string) { return this.s.sectionStudents(id); }
  @Roles('admin', 'teacher') @Post('qr/verify') @HttpCode(200) verify(@Body() b: QrVerifyDto) { return this.s.verify(b.token); }
  @Roles('admin', 'teacher') @Get('qr/public-key') publicKey() { return this.s.publicKey(); }
}
