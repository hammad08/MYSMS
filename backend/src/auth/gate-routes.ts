/**
 * The only routes the 'gate' (scanner device) role may call. RolesGuard enforces this list for gate tokens in addition to
 * each route's @Roles, so the attendance routes must also list 'gate' in their @Roles to be reachable.
 * Method, then path under the global prefix; the query string is ignored.
 */
export const GATE_ROUTES: ReadonlyArray<{ method: string; path: string }> = [
  { method: 'POST', path: '/api/v1/attendance/scan' },
  { method: 'POST', path: '/api/v1/attendance/sync' },
];

export function isGateRoute(method: string | undefined, url: string | undefined): boolean {
  const path = String(url ?? '').split('?')[0].replace(/\/+$/, '');
  const m = String(method ?? '').toUpperCase();
  return GATE_ROUTES.some((r) => r.method === m && r.path === path);
}
