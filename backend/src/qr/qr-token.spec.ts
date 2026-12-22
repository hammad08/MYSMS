import { randomUUID } from 'crypto';
import { hasValidSignature, newKeyPair, parseToken, privateKeyOf, publicKeyOf, signToken } from './qr-token';

const keys = newKeyPair(), p = { schoolId: randomUUID(), studentId: randomUUID(), version: 7 };
const token = signToken(p, privateKeyOf(keys));

describe('QR token', () => {
  it('carries the school, student and card version, and verifies with the public key alone', () => {
    expect(token).toMatch(/^SMS2\.[A-Za-z0-9_-]{50}\.[A-Za-z0-9_-]{86}$/);
    expect(Buffer.from(keys.publicKey, 'base64')).toHaveLength(32);
    const t = parseToken(token)!;
    expect(t).toMatchObject(p);
    expect(hasValidSignature(t, publicKeyOf(keys.publicKey))).toBe(true);
  });
  it('fails when any part is changed or another school signed it', () => {
    const [a, b, c] = token.split('.');
    const body = Buffer.from(b, 'base64url'); body[36] ^= 1; // another version
    expect(hasValidSignature(parseToken(`${a}.${body.toString('base64url')}.${c}`)!, publicKeyOf(keys.publicKey))).toBe(false);
    const sig = Buffer.from(c, 'base64url'); sig[0] ^= 1;
    expect(hasValidSignature(parseToken(`${a}.${b}.${sig.toString('base64url')}`)!, publicKeyOf(keys.publicKey))).toBe(false);
    expect(hasValidSignature(parseToken(token)!, publicKeyOf(newKeyPair().publicKey))).toBe(false);
  });
  it('refuses text that is not one of our cards', () => {
    for (const bad of ['', 'hello', 'https://example.com', token.slice(0, -1), `${token}A`, ` ${token}`, `${token}\n`, token.replace('SMS2', 'SMS1'), token.replace(/\./g, ',')]) expect(parseToken(bad)).toBeNull();
    const [a, b, c] = token.split('.'); // same bytes, second spelling of the last character
    const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    expect(parseToken(`${a}.${b}.${c.slice(0, -1)}${abc[abc.indexOf(c.slice(-1)) ^ 1]}`)).toBeNull();
  });
});
