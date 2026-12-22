import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { IsString, MaxLength } from 'class-validator';
import { Roles } from '../auth/decorators';
import { uuidParam } from '../staff/dto.helpers';
import { QrService } from './qr.service';

export class QrVerifyDto { @IsString() @MaxLength(500) token!: string }

@Controller()
export class QrController {
  constructor(private readonly s: QrService) {}

  @Roles('admin') @Get('students/:id/qr') card(@Param('id', uuidParam()) id: string) { return this.s.card(id); }
  @Roles('admin') @Post('students/:id/qr/regenerate') @HttpCode(200) regenerate(@Param('id', uuidParam()) id: string) { return this.s.regenerate(id); }
  @Roles('admin', 'teacher') @Post('qr/verify') @HttpCode(200) verify(@Body() b: QrVerifyDto) { return this.s.verify(b.token); }
  @Roles('admin', 'teacher') @Get('qr/public-key') publicKey() { return this.s.publicKey(); }
}
