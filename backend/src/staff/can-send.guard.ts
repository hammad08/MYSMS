import { applyDecorators, CanActivate, ExecutionContext, Injectable, SetMetadata, UseGuards } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SendingReadyService } from './sending-ready.service';
import { Sendable, StaffAccessService } from './staff-access.service';

const CAN_SEND = 'canSend', SENDS_NOW = 'sendsNow';

/** Route guard for whatever is sent to parents. Runs after the global auth and roles guards, so the caller is already verified. */
@Injectable()
export class CanSendGuard implements CanActivate {
  constructor(private readonly access: StaffAccessService, private readonly ready: SendingReadyService, private readonly reflector: Reflector) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    await this.access.assertCanSend(...this.reflector.getAllAndOverride<Sendable[]>(CAN_SEND, [ctx.getHandler(), ctx.getClass()]));
    if (this.reflector.get<boolean>(SENDS_NOW, ctx.getHandler())) await this.ready.assertOn();
    return true;
  }
}

/**
 * Put on a send route or controller next to @Roles('admin','teacher'): admins pass, teachers only when an admin allowed them to send this.
 * With several, one of them is enough, and the service must check which.
 * It does not look at the class: the service must check the teacher's own sections (TeacherScopeService).
 */
export const RequireCanSend = (...what: Sendable[]) => applyDecorators(SetMetadata(CAN_SEND, what), UseGuards(CanSendGuard));

/** Put beside @RequireCanSend on each route that puts a message on the queue: refused with 409 while WhatsApp is not connected. */
export const SendsNow = () => SetMetadata(SENDS_NOW, true);
