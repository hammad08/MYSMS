import { loadConfig } from '../config/config';
import { testEnv, TEST_KEY_A, TEST_KEY_B } from '../testing/test-app';
import { DecryptionError, FieldEncryptionService } from './field-encryption.service';
import { HashService } from './hash.service';

const svc = (over: Record<string, string> = {}) => new FieldEncryptionService(loadConfig(testEnv(over)));

describe('FieldEncryptionService (AES-256-GCM)', () => {
  it('round-trips, including unicode, and never repeats a ciphertext', () => {
    const s = svc();
    for (const v of ['35202-1234567-1', '', 'اردو متن ✓', 'x'.repeat(5000)]) {
      const c = s.encrypt(v, 'students.father_cnic');
      expect(c.startsWith('enc:v1:k1:')).toBe(true);
      expect(s.decrypt(c, 'students.father_cnic')).toBe(v);
    }
    expect(s.encrypt('same')).not.toBe(s.encrypt('same'));
    expect(s.encrypt('35202-1234567-1')).not.toContain('35202');
  });
  it('rejects tampering, a wrong context (aad), garbage and unknown key ids', () => {
    const s = svc(); const c = s.encrypt('secret', 'ctx');
    const parts = c.split(':'); const data = Buffer.from(parts[5], 'base64url');
    data[0] ^= 1; // always another byte; a fixed one is sometimes the byte that was there
    parts[5] = data.toString('base64url');
    expect(() => s.decrypt(parts.join(':'), 'ctx')).toThrow(DecryptionError);
    expect(() => s.decrypt(c, 'other')).toThrow(DecryptionError);
    expect(() => s.decrypt('not encrypted')).toThrow(DecryptionError);
    expect(() => s.decrypt(c.replace(':k1:', ':k9:'), 'ctx')).toThrow(/unknown key id/);
    expect(() => svc({ FIELD_ENC_KEY: TEST_KEY_B }).decrypt(c, 'ctx')).toThrow(/unknown key id/);
  });
  it('rotates: new key encrypts, the previous key still decrypts, rotate() moves values forward', () => {
    const old = svc().encrypt('35202-1234567-1', 'cnic');
    const rotated = svc({ FIELD_ENC_KEY: TEST_KEY_B, FIELD_ENC_KEY_PREVIOUS: TEST_KEY_A });
    expect(rotated.decrypt(old, 'cnic')).toBe('35202-1234567-1');
    expect(rotated.needsRotation(old)).toBe(true);
    const moved = rotated.rotate(old, 'cnic');
    expect(moved.startsWith('enc:v1:k2:')).toBe(true); expect(rotated.needsRotation(moved)).toBe(false);
    expect(rotated.rotate(moved, 'cnic')).toBe(moved);
    // once the old key is dropped, only rotated values survive
    const dropped = svc({ FIELD_ENC_KEY: TEST_KEY_B });
    expect(dropped.decrypt(moved, 'cnic')).toBe('35202-1234567-1');
    expect(() => dropped.decrypt(old, 'cnic')).toThrow(DecryptionError);
    expect(rotated.encrypt('new').startsWith('enc:v1:k2:')).toBe(true);
  });
});

describe('HashService (HMAC for CNIC linking)', () => {
  const h = new HashService(loadConfig(testEnv()));
  it('hashes the same CNIC identically however it is typed', () => {
    const a = h.cnicHash('35202-1234567-1'); const b = h.cnicHash('3520212345671'); const c = h.cnicHash(' 35202 1234567 1 ');
    expect(a).toMatch(/^[0-9a-f]{64}$/); expect(a).toBe(b); expect(a).toBe(c);
    expect(h.cnicHash('35202-1234567-2')).not.toBe(a);
  });
  it('returns null for something that is not a 13-digit CNIC', () => { expect(h.cnicHash('1234')).toBeNull(); expect(h.cnicHash('')).toBeNull(); });
  it('is keyed (another key gives another hash) and purpose-separated', () => {
    const other = new HashService(loadConfig(testEnv({ FIELD_HASH_KEY: Buffer.alloc(32, 4).toString('base64') })));
    expect(other.cnicHash('3520212345671')).not.toBe(h.cnicHash('3520212345671'));
    expect(h.hmac('cnic', '3520212345671')).not.toBe(h.hmac('phone', '3520212345671'));
  });
});
