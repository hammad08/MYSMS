import { applyDecorators, CanActivate, Injectable, UseGuards } from '@nestjs/common';
import { StaffAccessService } from './staff-access.service';

/** Route guard for sending diary and notices. Runs after the global auth and roles guards, so the caller is already verified. */
@Injectable()
export class CanSendGuard implements CanActivate {
  constructor(private readonly access: StaffAccessService) {}
  async canActivate(): Promise<boolean> { await this.access.assertCanSend(); return true; }
}

/**
 * Put on a send route next to @Roles('admin','teacher'): admins pass, teachers pass only when an admin set can_send.
 * Do NOT use it on results sending: that stays admin only through @Roles('admin').
 */
export const RequireCanSend = () => applyDecorators(UseGuards(CanSendGuard));
