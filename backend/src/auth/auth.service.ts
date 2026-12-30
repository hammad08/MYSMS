import { Inject, Injectable, Logger } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import { AuthContext } from '../tenancy/auth-context';
import { RequestContext } from '../tenancy/request-context';
import { TenantTx } from '../tenancy/tenant-tx';
import { SendingReadyService } from '../staff/sending-ready.service';
import { JwtVerifier, TokenRejected } from './jwt-verifier.service';
import { sendPermissions, PERMISSIONS } from './permissions';
import { timeToHHMM } from '../schools/school.mapper';
import { SUPABASE_AUTH_CLIENT, SupabaseAuthClient, SupabaseError, SupabaseSession } from './supabase/auth-client';

export interface MeResponse {
  id: string; name: string; email: string | null; role: string; school_id: string | null; school_name: string | null;
  preferred_language: 'en' | 'ur'; permissions: string[];
  assignments: { id: string; user_id: string; teacher_name: string | null; section_id: string; section_label: string | null; subject_id: string | null; subject_name: string | null }[];
  /** After this time a scanned card means late. Absent for super_admin. */
  late_cutoff?: string;
  /** False until WhatsApp is connected: the app then shows everything that sends to parents as coming soon. Absent for super_admin. */
  sending_on?: boolean;
}
export interface TokenPairResponse { access_token: string; refresh_token: string; token_type: 'Bearer'; expires_in: number; user: MeResponse }

@Injectable()
export class AuthService {
  private readonly log = new Logger('AuthService');
  constructor(
    @Inject(SUPABASE_AUTH_CLIENT) private readonly supa: SupabaseAuthClient,
    private readonly verifier: JwtVerifier,
    private readonly ctx: RequestContext,
    private readonly tx: TenantTx,
    private readonly ready: SendingReadyService,
  ) {}

  async login(email: string, password: string): Promise<TokenPairResponse> {
    const session = await this.wrap(() => this.supa.signInWithPassword(email, password), 'invalid_credentials');
    return this.pair(session);
  }

  async refresh(refreshToken: string): Promise<TokenPairResponse> {
    const session = await this.wrap(() => this.supa.refresh(refreshToken), 'unauthenticated');
    return this.pair(session);
  }

  async logout(accessToken: string): Promise<void> {
    await this.wrap(() => this.supa.signOut(accessToken), 'unauthenticated');
  }

  /** Current user from the verified token plus the staff profile, school and (for teachers) assignments. */
  async me(auth: AuthContext): Promise<MeResponse> {
    const base = { permissions: PERMISSIONS[auth.role] };
    if (auth.role === 'super_admin') {
      return { id: auth.userId, name: auth.displayName ?? auth.email ?? 'Super admin', email: auth.email, role: auth.role, school_id: null, school_name: null, preferred_language: 'en', assignments: [], ...base };
    }
    const sendingOn = await this.ready.isOn();
    return this.tx.run(async (db) => {
      const staff = await db.staffProfile.findFirst({ where: { authUserId: auth.userId, isActive: true, deletedAt: null } });
      const school = await db.school.findFirst({ where: { id: auth.schoolId!, deletedAt: null } });
      // Token role and database role must agree; a stale token after a role change does not get the old rights from /me.
      if (!staff || !school || !school.isActive || staff.role !== auth.role) throw ApiError.forbidden('This account is not active for this school');
      const settings = await db.schoolSettings.findFirst({ where: { schoolId: school.id }, select: { lateCutoff: true } });
      const rows = auth.role === 'teacher'
        ? await db.teacherAssignment.findMany({
          where: { staffId: staff.id, deletedAt: null },
          include: { section: { include: { class: true } }, subject: true },
          orderBy: { createdAt: 'asc' },
        })
        : [];
      return {
        id: auth.userId, name: staff.name, email: staff.email ?? auth.email, role: auth.role, school_id: school.id, school_name: school.name,
        preferred_language: staff.preferredLanguage === 'ur' ? 'ur' : 'en',
        permissions: auth.role === 'teacher' ? [...base.permissions, ...sendPermissions(staff)] : base.permissions,
        late_cutoff: settings ? timeToHHMM(settings.lateCutoff) : '08:30',
        sending_on: sendingOn,
        assignments: rows.map((a) => ({
          id: a.id, user_id: auth.userId, teacher_name: staff.name, section_id: a.sectionId,
          section_label: `${a.section.class.name} ${a.section.name}`, subject_id: a.subjectId, subject_name: a.subject?.name ?? null,
        })),
      };
    });
  }

  private async pair(s: SupabaseSession): Promise<TokenPairResponse> {
    let auth: AuthContext;
    try { auth = await this.verifier.verify(s.accessToken); }
    catch (e) {
      if (e instanceof TokenRejected) { this.log.warn(`Sign-in succeeded but the token is unusable: ${e.reason}`); throw ApiError.forbidden('This account is not set up for this application'); }
      throw e;
    }
    // The token was just issued by Supabase and verified above, so it is safe to act as this user for building the response.
    this.ctx.setAuth(auth);
    const user = await this.me(auth);
    return { access_token: s.accessToken, refresh_token: s.refreshToken, token_type: 'Bearer', expires_in: s.expiresIn, user };
  }

  private async wrap<T>(fn: () => Promise<T>, onInvalid: 'invalid_credentials' | 'unauthenticated'): Promise<T> {
    try { return await fn(); }
    catch (e) {
      if (e instanceof SupabaseError) {
        if (e.kind === 'invalid') throw onInvalid === 'invalid_credentials' ? ApiError.invalidCredentials() : ApiError.unauthenticated('Invalid or expired refresh token');
        this.log.error(`Supabase: ${e.message}`);
        throw ApiError.upstream('The sign-in service is unavailable, try again shortly');
      }
      throw e;
    }
  }
}
