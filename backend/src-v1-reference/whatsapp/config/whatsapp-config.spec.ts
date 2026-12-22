import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { CryptoService } from './crypto.service';
import { WhatsappConfigService } from './whatsapp-config.service';
import { WhatsappSettingsController } from './whatsapp-config.controller';
import { AuditService } from '../../audit/audit.service';
import { AuditInterceptor } from '../../audit/audit.interceptor';
import { ROLES_KEY } from '../../auth/decorators';

const K1 = Buffer.alloc(32, 1).toString('base64');
const K2 = Buffer.alloc(32, 2).toString('base64');
const TOKEN = 'EAAGsecretTOKENvalue1234';
const SECRET = 'webhooksecretvalue9876';
const VERIFY = 'verifytokenvalue5555';

describe('CryptoService', () => {
  const c = new CryptoService({ WHATSAPP_ENC_KEY: K1 });
  it('round-trips and uses a fresh IV each time', () => {
    const a = c.encrypt(TOKEN), b = c.encrypt(TOKEN);
    expect(a).not.toBe(b);
    expect(a).not.toContain(TOKEN);
    expect(a.startsWith('v1.k1.')).toBe(true);
    expect(c.decrypt(a)).toBe(TOKEN);
  });
  it('rejects tampered ciphertext, tag and key id', () => {
    const p = c.encrypt(TOKEN).split('.');
    const flip = (s: string) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);
    expect(() => c.decrypt([p[0], p[1], p[2], p[3], flip(p[4])].join('.'))).toThrow(/Decryption failed/);
    expect(() => c.decrypt([p[0], p[1], p[2], flip(p[3]), p[4]].join('.'))).toThrow(/Decryption failed/);
    expect(() => c.decrypt([p[0], 'k9', p[2], p[3], p[4]].join('.'))).toThrow(/Unknown encryption key id/);
  });
  it('fails with the wrong key', () => {
    const other = new CryptoService({ WHATSAPP_ENC_KEY: K2 });
    expect(() => other.decrypt(c.encrypt(TOKEN))).toThrow(/Decryption failed/);
  });
  it('fails clearly when the key is missing or the wrong length', () => {
    expect(() => new CryptoService({})).toThrow(/WHATSAPP_ENC_KEY is not set/);
    expect(() => new CryptoService({ WHATSAPP_ENC_KEY: Buffer.alloc(16).toString('base64') })).toThrow(/exactly 32 bytes/);
  });
  it('supports rotation via key id', () => {
    const old = c.encrypt(TOKEN);
    const rotated = new CryptoService({ WHATSAPP_ENC_KEY: K2, WHATSAPP_ENC_KEY_ID: 'k2', WHATSAPP_ENC_KEY_PREVIOUS: `k1:${K1}` });
    expect(rotated.decrypt(old)).toBe(TOKEN);
    expect(rotated.needsRotation(old)).toBe(true);
    const fresh = rotated.encrypt(TOKEN);
    expect(fresh.startsWith('v1.k2.')).toBe(true);
    expect(rotated.needsRotation(fresh)).toBe(false);
  });
});

function setup(initialTemplates: any[] = []) {
  const crypto = new CryptoService({ WHATSAPP_ENC_KEY: K1 });
  let cfg: any = null;
  const tpls = [...initialTemplates];
  const prisma: any = {
    whatsappConfig: {
      findFirst: jest.fn(async () => cfg),
      create: jest.fn(async ({ data }: any) => (cfg = { id: 'c1', updated_at: new Date(), ...data })),
      update: jest.fn(async ({ data }: any) => (cfg = { ...cfg, ...data })),
    },
    whatsappTemplate: {
      findMany: jest.fn(async ({ where }: any) => tpls.filter((t) => (!where.purpose || t.purpose === where.purpose) && (!where.status || t.status === where.status))),
      findUnique: jest.fn(async ({ where }: any) => tpls.find((t) => t.id === where.id) ?? null),
      update: jest.fn(async ({ where, data }: any) => Object.assign(tpls.find((t) => t.id === where.id), data)),
      upsert: jest.fn(async ({ where, update, create }: any) => {
        const t = tpls.find((x) => x.name === where.name_language.name && x.language === where.name_language.language);
        if (t) return Object.assign(t, update);
        const n = { id: `t${tpls.length}`, ...create }; tpls.push(n); return n;
      }),
    },
  };
  const api = { listTemplates: jest.fn(async () => [
    { name: 'result_term', language: 'en', status: 'APPROVED', components: [{ type: 'BODY', text: 'Hi {{1}}, {{2}} {{1}}' }] },
    { name: 'notice_x', language: 'en', status: 'PENDING', components: [] },
  ]) };
  return { svc: new WhatsappConfigService(prisma, crypto, api), prisma, api, tpls };
}
const full = { phone_number_id: '1234567890', waba_id: '9876543210', access_token: TOKEN, webhook_secret: SECRET, verify_token: VERIFY };

describe('WhatsappConfigService settings', () => {
  it('GET never contains secrets, only masks (<=4 chars) and booleans', async () => {
    const { svc, prisma } = setup();
    await svc.put(full);
    const out = JSON.stringify(await svc.get());
    for (const s of [TOKEN, SECRET, VERIFY]) expect(out).not.toContain(s);
    expect(out).not.toContain('encrypted');
    const g: any = await svc.get();
    expect(g).toMatchObject({ has_access_token: true, access_token_masked: '****1234', has_webhook_secret: true, has_verify_token: true });
    expect(prisma.whatsappConfig.create.mock.calls[0][0].data.access_token_encrypted).not.toContain(TOKEN);
  });
  it('reports has_* false when unset and requires all fields on first setup', async () => {
    const { svc } = setup();
    expect(await svc.get()).toMatchObject({ has_access_token: false, access_token_masked: null });
    await expect(svc.put({ access_token: TOKEN })).rejects.toMatchObject({ status: 422 });
  });
  it('partial update re-encrypts only provided secrets', async () => {
    const { svc, prisma } = setup();
    await svc.put(full);
    await svc.put({ access_token: 'NEWTOKENVALUE0000' });
    expect(Object.keys(prisma.whatsappConfig.update.mock.calls[0][0].data)).toEqual(['access_token_encrypted']);
  });
});

describe('templates', () => {
  it('sync stores name, language, status, variables via fake client', async () => {
    const { svc, api, tpls } = setup();
    await svc.put(full);
    await svc.syncTemplates();
    expect(api.listTemplates).toHaveBeenCalledWith({ wabaId: '9876543210', accessToken: TOKEN });
    expect(tpls).toHaveLength(2);
    expect(tpls[0]).toMatchObject({ name: 'result_term', status: 'approved', variables_schema: { components: { body: { count: 2 } } } });
    expect(tpls[1].status).toBe('pending');
  });
  it('non-approved template cannot be selected; approved can', async () => {
    const { svc, tpls } = setup();
    await svc.put(full);
    await svc.syncTemplates();
    await expect(svc.selectForPurpose(tpls[1].id, 'notice')).rejects.toMatchObject({ status: 409 });
    await expect(svc.selectForPurpose(tpls[0].id, 'diary')).resolves.toMatchObject({ purpose: 'diary' });
  });
  it('purpose listing returns approved only', async () => {
    const { svc, tpls } = setup();
    await svc.put(full);
    await svc.syncTemplates();
    tpls[1].purpose = 'result';
    expect((await svc.listTemplates('result')).map((t: any) => t.name)).toEqual(['result_term']);
  });
});

describe('controller, roles and audit', () => {
  it('is admin only', () => {
    expect(Reflect.getMetadata(ROLES_KEY, WhatsappSettingsController)).toEqual(['admin']);
  });
  it('audit payload from a PUT contains no secret', async () => {
    const { svc } = setup();
    const rows: any[] = [];
    const audit = new AuditService({ auditLog: { create: async ({ data }: any) => rows.push(data) } } as any);
    const ic = new AuditInterceptor(new Reflector(), audit);
    const ctrl = new WhatsappSettingsController(svc);
    const ctx: any = {
      getHandler: () => WhatsappSettingsController.prototype.put,
      getClass: () => WhatsappSettingsController,
      getType: () => 'http',
      switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u' }, params: {}, headers: {}, body: full }) }),
    };
    const result = await ctrl.put(full);
    await lastValueFrom(ic.intercept(ctx, { handle: () => of(result) }));
    await new Promise((r) => setImmediate(r));
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe('whatsapp_settings.update');
    const dump = JSON.stringify(rows[0]);
    for (const s of [TOKEN, SECRET, VERIFY, 'v1.k1.']) expect(dump).not.toContain(s);
    expect(dump).not.toContain('****1234'); // masked tails are stripped too
  });
});
