import { redact, redactString } from './redact';

describe('log redaction', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl';
  it('removes tokens', () => {
    expect(redactString(`Authorization: Bearer ${jwt}`)).not.toContain('eyJ');
    expect(redactString(`token=${jwt} x`)).toBe('token=[TOKEN] x');
    expect(redactString('Bearer abc.def-ghi')).toBe('Bearer [TOKEN]');
  });
  it('removes CNICs (with and without dashes)', () => {
    expect(redactString('father 35202-1234567-1 here')).toBe('father [CNIC] here');
    expect(redactString('cnic 3520212345671')).toBe('cnic [CNIC]');
  });
  it('shortens phone numbers to the last 4 digits', () => {
    for (const p of ['+923001234567', '0300-1234567', '03001234567', '+92 300 1234567', '923001234567']) {
      const out = redactString(`to ${p} failed`); expect(out).toBe('to ***4567 failed');
    }
  });
  it('leaves ids, dates and numbers alone', () => {
    const s = 'request_id=3f2b8c1e-1234-4abc-9def-0123456789ab 2026-12-22T10:30:00Z 150ms status=200 school=11111111-2222-3333-4444-555555555555';
    expect(redactString(s)).toBe(s);
  });
  it('redacts encrypted values', () => { expect(redactString('v=enc:v1:k1:abc_-:def:ghi')).toBe('v=[ENCRYPTED]'); });
  it('redacts by key name in nested objects, arrays and errors', () => {
    const out: any = redact({ user: 'u1', password: 'pw', nested: { whatsapp_number: '+923001234567', refresh_token: 'r', ok: 1 }, list: [{ cnic: '1' }, 'call +923001234567'], err: new Error(`bad ${jwt}`) });
    expect(out.password).toBe('[REDACTED]'); expect(out.nested.whatsapp_number).toBe('[REDACTED]'); expect(out.nested.refresh_token).toBe('[REDACTED]'); expect(out.nested.ok).toBe(1);
    expect(out.list[0].cnic).toBe('[REDACTED]'); expect(out.list[1]).toBe('call ***4567'); expect(out.user).toBe('u1');
    expect(JSON.stringify(out)).not.toContain('eyJ');
  });
  it('survives cycles and deep nesting', () => { const a: any = {}; a.a = a; expect(() => redact(a)).not.toThrow(); });
});
