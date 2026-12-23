import { parseOwnerArgs, runOwner } from './platform-owner.cli';

const env = { OWNER_PASSWORD: 'a-long-password' };
const whatsapp = ['whatsapp', '--email', 'o@p.test', '--api'];

describe('platform-owner script', () => {
  it('takes secrets from the environment only and sends them only over https', () => {
    expect(parseOwnerArgs(['create', '--email', 'O@P.test', '--name', 'Owner'], env)).toEqual({ command: 'create', email: 'o@p.test', name: 'Owner', password: env.OWNER_PASSWORD });
    expect(parseOwnerArgs([...whatsapp, 'https://a.test/api/v1/'], { ...env, WA_ACCESS_TOKEN: ' tok ', WA_APP_SECRET: '' })).toMatchObject({ api: 'https://a.test', details: { access_token: 'tok' } });
    expect(parseOwnerArgs([...whatsapp, 'http://localhost:3000'], env)).toMatchObject({ api: 'http://localhost:3000' });
    for (const bad of [[], ['create', '--email', 'o@p.test'], ['create', '--email', 'nope', '--name', 'O'], ['create', '--password', 'x'], [...whatsapp, 'http://a.test'], [...whatsapp, 'http://localhost.evil.test'], [...whatsapp, 'http://localhost:x@evil.test'], [...whatsapp, 'https://a.test@evil.test'], [...whatsapp, 'nonsense']]) expect(() => parseOwnerArgs(bad, env)).toThrow();
    expect(() => parseOwnerArgs(['create', '--email', 'o@p.test', '--name', 'O'], { OWNER_PASSWORD: 'short' })).toThrow(/12/);
  });

  it('creates an account that belongs to no school', async () => {
    const createUser = jest.fn().mockResolvedValue({ id: 'u' });
    await runOwner({ command: 'create', email: 'o@p.test', name: 'O', password: 'p' }, { admin: { createUser }, fetch, log: () => undefined });
    expect(createUser).toHaveBeenCalledWith({ email: 'o@p.test', password: 'p', appMetadata: { role: 'super_admin' }, userMetadata: { name: 'O' } });
  });

  it('says what is stored and which templates are approved, without a secret', async () => {
    const lines: string[] = [], calls: string[] = [];
    const answers: Record<string, unknown> = {
      'POST /auth/login': { access_token: 'TOKEN' }, 'PUT /platform/whatsapp/config': {}, 'POST /platform/whatsapp/templates/sync': {},
      'GET /platform/whatsapp/config': { phone_number_id: '1', waba_id: '2', has_access_token: true, has_app_secret: false, has_verify_token: true, configured: true },
      'GET /platform/whatsapp/templates': { data: [{ name: 'result_report', language: 'ur', status: 'rejected', rejection_reason: 'TAG' }] },
    };
    const api = (async (url: string, init: RequestInit) => { const k = `${init.method} ${url.replace('https://a.test/api/v1', '')}`; calls.push(k); return new Response(JSON.stringify(answers[k])); }) as unknown as typeof fetch;
    await runOwner({ command: 'whatsapp', email: 'o@p.test', api: 'https://a.test', password: 'PASS', details: { access_token: 'SECRET' } }, { fetch: api, log: (l) => lines.push(l) });
    expect(calls).toEqual(['POST /auth/login', 'PUT /platform/whatsapp/config', 'GET /platform/whatsapp/config', 'POST /platform/whatsapp/templates/sync', 'GET /platform/whatsapp/templates']);
    expect(lines.join('\n')).toContain('App secret: MISSING'); expect(lines.join('\n')).toContain('result_report (ur): rejected, TAG');
    expect(lines.join('\n')).not.toMatch(/SECRET|PASS\b|TOKEN/);
  });
});
