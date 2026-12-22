import { createPrivateKey, createPublicKey, generateKeyPairSync, KeyObject, sign, verify } from 'crypto';

/**
 * Text inside a student's QR code: `SMS2.<payload>.<signature>`, both base64url without padding.
 * payload (37 bytes): 0x02, school id (16), student id (16), qr_version (unsigned 32-bit, big-endian).
 * signature (64 bytes): Ed25519 over the ASCII text `SMS2.<payload>` with the school's private key.
 * It names the student and proves the school issued the card. It is not a login and holds no name, phone or CNIC.
 */
export const QR_PREFIX = 'SMS2';
const FORMAT = 2;

export interface QrPayload { schoolId: string; studentId: string; version: number }
export interface QrKeyPair { publicKey: string; privateKey: string }

const uuidBytes = (id: string) => Buffer.from(id.replace(/-/g, ''), 'hex');
const uuidText = (b: Buffer) => b.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

/** Both keys as raw 32 bytes in base64. */
export function newKeyPair(): QrKeyPair {
  const jwk = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  return { publicKey: Buffer.from(jwk.x!, 'base64url').toString('base64'), privateKey: Buffer.from(jwk.d!, 'base64url').toString('base64') };
}

const toUrl = (raw: string) => Buffer.from(raw, 'base64').toString('base64url');
export const privateKeyOf = (k: QrKeyPair): KeyObject => createPrivateKey({ key: { kty: 'OKP', crv: 'Ed25519', d: toUrl(k.privateKey), x: toUrl(k.publicKey) }, format: 'jwk' });
export const publicKeyOf = (publicKey: string): KeyObject => createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: toUrl(publicKey) }, format: 'jwk' });

export function signToken(p: QrPayload, key: KeyObject): string {
  const body = Buffer.alloc(37);
  body[0] = FORMAT;
  uuidBytes(p.schoolId).copy(body, 1);
  uuidBytes(p.studentId).copy(body, 17);
  body.writeUInt32BE(p.version, 33);
  const text = `${QR_PREFIX}.${body.toString('base64url')}`;
  return `${text}.${sign(null, Buffer.from(text), key).toString('base64url')}`;
}

/** What the text claims, unverified. Null when it is not one of our cards. */
export function parseToken(token: string): (QrPayload & { signed: string; signature: Buffer }) | null {
  const m = /^(SMS2\.([A-Za-z0-9_-]{50}))\.([A-Za-z0-9_-]{86})$/.exec(token);
  if (!m) return null;
  const body = Buffer.from(m[2], 'base64url'), signature = Buffer.from(m[3], 'base64url');
  // Only the one canonical spelling of the bytes is accepted.
  if (body[0] !== FORMAT || body.toString('base64url') !== m[2] || signature.toString('base64url') !== m[3]) return null;
  return { schoolId: uuidText(body.subarray(1, 17)), studentId: uuidText(body.subarray(17, 33)), version: body.readUInt32BE(33), signed: m[1], signature };
}

export const hasValidSignature = (t: { signed: string; signature: Buffer }, key: KeyObject): boolean => verify(null, Buffer.from(t.signed), key, t.signature);
