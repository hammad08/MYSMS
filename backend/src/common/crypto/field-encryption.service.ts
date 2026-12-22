import { Inject, Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { AppConfig, KeySpec } from '../config/config';
import { APP_CONFIG } from '../config/config.module';

const PREFIX = 'enc:v1';

export class DecryptionError extends Error {
  constructor(reason: string) { super(`Decryption failed: ${reason}`); this.name = 'DecryptionError'; }
}

/**
 * AES-256-GCM for fields such as the father's CNIC or WhatsApp secrets.
 * Stored form: enc:v1:<key id>:<iv>:<tag>:<ciphertext> (base64url). New values use the active key; values written with a
 * previous key still decrypt. To rotate: set a new FIELD_ENC_KEY, move the old one to FIELD_ENC_KEY_PREVIOUS, then run
 * rotate() over stored values (needsRotation() finds them) and finally drop the old key.
 * `aad` binds a ciphertext to its use (for example "students.father_cnic"), so it cannot be pasted into another column.
 */
@Injectable()
export class FieldEncryptionService {
  private readonly active: KeySpec;
  private readonly keys = new Map<string, Buffer>();

  constructor(@Inject(APP_CONFIG) cfg: AppConfig) {
    this.active = cfg.fieldEnc.active;
    for (const k of [cfg.fieldEnc.active, ...cfg.fieldEnc.previous]) this.keys.set(k.id, k.key);
  }

  get activeKeyId(): string { return this.active.id; }

  encrypt(plain: string, aad = ''): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.active.key, iv);
    c.setAAD(Buffer.from(aad, 'utf8'));
    const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return [PREFIX, this.active.id, iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join(':');
  }

  decrypt(stored: string, aad = ''): string {
    const p = stored.split(':');
    if (p.length !== 6 || `${p[0]}:${p[1]}` !== PREFIX) throw new DecryptionError('unrecognised format');
    const key = this.keys.get(p[2]);
    if (!key) throw new DecryptionError('unknown key id');
    try {
      const d = createDecipheriv('aes-256-gcm', key, Buffer.from(p[3], 'base64url'));
      d.setAAD(Buffer.from(aad, 'utf8'));
      d.setAuthTag(Buffer.from(p[4], 'base64url'));
      return Buffer.concat([d.update(Buffer.from(p[5], 'base64url')), d.final()]).toString('utf8');
    } catch {
      throw new DecryptionError('authentication failed');
    }
  }

  needsRotation(stored: string): boolean { return stored.split(':')[2] !== this.active.id; }

  /** Re-encrypts with the active key. A no-op copy when already on it. */
  rotate(stored: string, aad = ''): string { return this.needsRotation(stored) ? this.encrypt(this.decrypt(stored, aad), aad) : stored; }
}
