/** 'gate' is the scanner device account: it may call only the routes listed in auth/gate-routes.ts. */
export type Role = 'super_admin' | 'admin' | 'teacher' | 'gate';
export const ROLES: readonly Role[] = ['super_admin', 'admin', 'teacher', 'gate'];

/** The verified identity of the caller. Built only from a verified token; nothing in the request body, query or headers can set it. */
export interface AuthContext {
  readonly userId: string;
  readonly role: Role;
  /** null only for super_admin. */
  readonly schoolId: string | null;
  readonly email: string | null;
  readonly displayName: string | null;
}
