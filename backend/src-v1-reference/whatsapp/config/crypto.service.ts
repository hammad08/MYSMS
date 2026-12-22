import { Injectable, OnModuleInit } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

/**
 * AES-256-GCM for WhatsApp secrets.
 * Format: `v1.<keyId>.<iv b64url>.<tag b64url>.<ciphertext b64url>`; keyId and version are bound as AAD.
 * Env: WHATSAPP_ENC_KEY (32 bytes base64, current key), WHATSAPP_ENC_KEY_ID (default "k1"),
 *      WHATSAPP_ENC_KEY_PREVIOUS (optional, "id:base64,id2:base64", decrypt-only, for rotation).
 */
const VERSION = 'v1';
const ID_RE = /^[A-Za-z0-9_-]{1,32}$/;

function parseKey(raw: string | undefined, label: string): Buffer {
  if (!raw) throw new Error(`${label} is not set: provide a 32-byte key encoded as base64 (openssl rand -base64 32)`);
  const key = Buffer.from(raw.trim(), 'base64');
  if (key.length !== 32) throw new Error(`${label} must decode to exactly 32 bytes (got ${key.length}); use openssl rand -base64 32`);
  return key;
}

@Injectable()
export class CryptoService implements OnModuleInit {
  private readonly keys = new Map<string, Buffer>();
  readonly currentKeyId: string;

  constructor(env: Record<string, string | undefined> = process.env) {
    this.currentKeyId = env.WHATSAPP_ENC_KEY_ID?.trim() || 'k1';
    if (!ID_RE.test(this.currentKeyId)) throw new Error('WHATSAPP_ENC_KEY_ID must match [A-Za-z0-9_-]{1,32}');
    this.keys.set(this.currentKeyId, parseKey(env.WHATSAPP_ENC_KEY, 'WHATSAPP_ENC_KEY'));
    for (const part of (env.WHATSAPP_ENC_KEY_PREVIOUS ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
      const i = part.indexOf(':');
      const id = part.slice(0, i);
      if (i < 1 || !ID_RE.test(id)) throw new Error('WHATSAPP_ENC_KEY_PREVIOUS entries must look like id:base64key');
      if (this.keys.has(id)) throw new Error(`Duplicate encryption key id "${id}"`);
      this.keys.set(id, parseKey(part.slice(i + 1), `WHATSAPP_ENC_KEY_PREVIOUS[${id}]`));
    }
  }

  /** Construction already validated the keys; kept so a failure surfaces at bootstrap. */
  onModuleInit() { /* no-op */ }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const aad = Buffer.from(`${VERSION}.${this.currentKeyId}`);
    const c = createCipheriv('aes-256-gcm', this.keys.get(this.currentKeyId)!, iv);
    c.setAAD(aad);
    const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return [VERSION, this.currentKeyId, iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
  }

  decrypt(payload: string): string {
    const p = payload.split('.');
    if (p.length !== 5 || p[0] !== VERSION) throw new Error('Unsupported ciphertext format');
    const key = this.keys.get(p[1]);
    if (!key) throw new Error('Unknown encryption key id');
    const iv = Buffer.from(p[2], 'base64url');
    const tag = Buffer.from(p[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16) throw new Error('Malformed ciphertext');
    try {
      const d = createDecipheriv('aes-256-gcm', key, iv);
      d.setAAD(Buffer.from(`${p[0]}.${p[1]}`));
      d.setAuthTag(tag);
      return Buffer.concat([d.update(Buffer.from(p[4], 'base64url')), d.final()]).toString('utf8');
    } catch {
      throw new Error('Decryption failed (wrong key or tampered data)');
    }
  }

  /** True when the value was written with a key other than the current one (re-encrypt on next write). */
  needsRotation(payload: string): boolean {
    return payload.split('.')[1] !== this.currentKeyId;
  }
}
