import { Global, Module } from '@nestjs/common';
import { CanSendGuard } from './can-send.guard';
import { SendingReadyService } from './sending-ready.service';
import { StaffAccessService } from './staff-access.service';
import { StaffAccountService } from './staff-account.service';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

/** Global so other tasks can use @RequireCanSend() and StaffAccessService without importing this module. */
@Global()
@Module({
  controllers: [StaffController],
  providers: [StaffService, StaffAccountService, StaffAccessService, SendingReadyService, CanSendGuard],
  exports: [StaffAccountService, StaffAccessService, SendingReadyService, CanSendGuard],
})
export class StaffModule {}
