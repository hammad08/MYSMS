import { Inject, Injectable, Logger } from '@nestjs/common';
import { SUPABASE_ADMIN_CLIENT, SupabaseAdminClient, SupabaseError } from '../auth/supabase/auth-client';
import { ApiError } from '../common/errors/api-error';
import { maskPhone } from '../common/http/mask';
import type { Tx } from '../tenancy/prisma-client';

export interface NewAccount {
  /** Omitted = the identity provider chooses one. */
  id?: string;
  schoolId: string;
  role: 'admin' | 'teacher' | 'gate';
  name: string;
  email: string;
  phone?: string | null;
  preferredLanguage?: 'en' | 'ur';
  /** Omitted = created without a password (invite / reset email path). */
  temporaryPassword?: string;
  canSendResults?: boolean; canSendDiary?: boolean; canSendNotices?: boolean;
}

/** The three flags as the API and the audit log name them. */
export const canSend = (s: { canSendResults: boolean; canSendDiary: boolean; canSendNotices: boolean }) =>
  ({ can_send_results: s.canSendResults, can_send_diary: s.canSendDiary, can_send_notices: s.canSendNotices });

export const toStaffUser = (s: any) => ({
  id: s.authUserId, name: s.name, email: s.email, phone_masked: s.phone ? maskPhone(s.phone) : null, role: s.role,
  preferred_language: s.preferredLanguage, is_active: s.isActive, ...canSend(s), created_at: s.createdAt.toISOString(),
});

/**
 * Creates a login (through the identity provider) and its staff profile. Takes the caller's transaction, so the profile and
 * the caller's audit row commit together. The identity provider cannot join a database transaction, so when anything after
 * the account was created fails the account is disabled again (best effort) and the error is rethrown.
 */
@Injectable()
export class StaffAccountService {
  private readonly log = new Logger('StaffAccount');
  constructor(@Inject(SUPABASE_ADMIN_CLIENT) private readonly admin: SupabaseAdminClient) {}

  async create(db: Tx, a: NewAccount, after?: (profile: { id: string; authUserId: string }) => Promise<void>) {
    let userId: string;
    try {
      ({ id: userId } = await this.admin.createUser({
        id: a.id, email: a.email, password: a.temporaryPassword,
        appMetadata: { role: a.role, school_id: a.schoolId }, userMetadata: { name: a.name },
      }));
    } catch (e) { throw this.mapError(e); }
    try {
      const profile = await db.staffProfile.create({
        data: {
          schoolId: a.schoolId, authUserId: userId, role: a.role, name: a.name, email: a.email, phone: a.phone ?? null,
          preferredLanguage: a.preferredLanguage ?? 'en', ...(a.role === 'teacher' ? { canSendResults: !!a.canSendResults, canSendDiary: !!a.canSendDiary, canSendNotices: !!a.canSendNotices } : {}),
        },
      });
      if (after) await after(profile);
      return profile;
    } catch (e) {
      await this.admin.disableUser(userId).catch((err) => this.log.error(`Could not disable orphan account ${userId}: ${(err as Error).message}`));
      throw e;
    }
  }

  async setActive(userId: string, active: boolean): Promise<void> {
    try { await (active ? this.admin.enableUser(userId) : this.admin.disableUser(userId)); } catch (e) {
      // Disabling an account the provider no longer has already achieves the goal.
      if (!active && e instanceof SupabaseError && e.kind === 'not_found') return;
      throw this.mapError(e);
    }
  }

  async setPassword(userId: string, password: string): Promise<void> {
    try { await this.admin.setPassword(userId, password); } catch (e) {
      if (e instanceof SupabaseError && e.kind === 'conflict') throw ApiError.validation([{ field: 'temporary_password', code: 'weak', message: 'Choose a stronger password' }]);
      throw this.mapError(e);
    }
  }

  mapError(e: unknown): unknown {
    if (e instanceof SupabaseError) {
      if (e.kind === 'conflict') return ApiError.conflict('An account with this email already exists');
      if (e.kind === 'not_found') return ApiError.notFound('Account not found in the sign-in service');
      this.log.error(`Identity provider: ${e.message}`);
      return ApiError.upstream('The sign-in service is unavailable, try again shortly');
    }
    return e;
  }
}
