import { auditJson, sanitizeForAudit } from './audit.sanitize';

describe('sanitizeForAudit', () => {
  it('redacts secret keys at any depth', () => {
    const out: any = sanitizeForAudit({ name: 'a', password: 'p', nested: { access_token: 't', service_key: 'k', ok: 1, list: [{ refresh_token: 'z', keep: true }] }, api_key: 'x' });
    expect(out).toEqual({ name: 'a', password: '[REDACTED]', nested: { access_token: '[REDACTED]', service_key: '[REDACTED]', ok: 1, list: [{ refresh_token: '[REDACTED]', keep: true }] }, api_key: '[REDACTED]' });
  });
  it('does not redact harmless keys that merely contain a secret-looking fragment', () => {
    expect(sanitizeForAudit({ pass_mark_preset: 40, pass_mark: 33, passed: true, footprint: 1, temporary_password: 'x', pass: 'y', new_password: 'z', otp: '123456' }))
      .toEqual({ pass_mark_preset: 40, pass_mark: 33, passed: true, footprint: 1, temporary_password: '[REDACTED]', pass: '[REDACTED]', new_password: '[REDACTED]', otp: '[REDACTED]' });
  });
  it('removes CNIC values by key and by pattern in text', () => {
    const out = JSON.stringify(sanitizeForAudit({ father_cnic: '35202-1234567-1', cnic: null, note: 'CNIC 35202-1234567-1 and 3520212345671 seen' }));
    expect(out).not.toMatch(/1234567/);
    expect(out).toContain('[CNIC]');
    expect((sanitizeForAudit({ cnic: null }) as any).cnic).toBeNull();
  });
  it('masks phones to the last 4 digits by key and in text, and keeps already masked values', () => {
    const out: any = sanitizeForAudit({ phone: '+923001234567', whatsapp_number: '03001234567', mobile: 3001234567, phone_masked: '********4567', whatsapp_opt_in: true, note: 'call +923001234567 now' });
    expect(out.phone).toBe('********4567'); expect(out.whatsapp_number).toBe('*******4567'); expect(out.mobile).toMatch(/^\*+4567$/);
    expect(out.phone_masked).toBe('********4567'); expect(out.whatsapp_opt_in).toBe(true);
    expect(out.note).toBe('call ***4567 now');
    expect(JSON.stringify(out)).not.toMatch(/300123|0300/);
  });
  it('scrubs tokens inside free text', () => {
    expect(JSON.stringify(sanitizeForAudit({ msg: 'sent Bearer abc.def.ghi and eyJhbGciOi.eyJzdWIiOi.sig123' }))).not.toMatch(/abc\.def|eyJhbGci/);
  });
  it('survives cycles, depth, dates, bigint, functions', () => {
    const a: any = { x: 1, d: new Date('2026-01-02T03:04:05Z'), b: BigInt(5), f: () => 1 }; a.self = a;
    const out: any = sanitizeForAudit(a);
    expect(out).toEqual({ x: 1, d: '2026-01-02T03:04:05.000Z', b: '5', self: '[circular]' });
    let deep: any = { v: 1 }; for (let i = 0; i < 20; i++) deep = { n: deep };
    expect(JSON.stringify(sanitizeForAudit(deep))).toContain('[truncated]');
  });
  it('auditJson returns null for nothing and caps size', () => {
    expect(auditJson(undefined)).toBeNull(); expect(auditJson(null)).toBeNull();
    expect(auditJson('text')).toEqual({ value: 'text' });
    expect(auditJson({ big: 'x'.repeat(20000) })).toEqual({ _truncated: true });
  });
});
