export type RoleName = 'admin' | 'teacher' | 'gate';

export interface AuthUser {
  id: string;
  role: RoleName;
  name: string;
}

export interface JwtPayload {
  sub: string;
  role: RoleName;
  name: string;
}
