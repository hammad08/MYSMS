import { Global, Module } from '@nestjs/common';
import { CanSendGuard } from './can-send.guard';
import { StaffAccessService } from './staff-access.service';
import { StaffAccountService } from './staff-account.service';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

/** Global so other tasks can use @RequireCanSend() and StaffAccessService without importing this module. */
@Global()
@Module({
  controllers: [StaffController],
  providers: [StaffService, StaffAccountService, StaffAccessService, CanSendGuard],
  exports: [StaffAccountService, StaffAccessService, CanSendGuard],
})
export class StaffModule {}
