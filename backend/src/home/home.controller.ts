import { Controller, Get } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { HomeService } from './home.service';

@Controller('home')
export class HomeController {
  constructor(private readonly s: HomeService) {}

  @Roles('admin', 'teacher') @Get() summary() { return this.s.summary(); }
}
