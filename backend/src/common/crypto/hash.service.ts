import { Inject, Injectable } from '@nestjs/common';
import { createHmac } from 'crypto';
import { AppConfig } from '../config/config';
import { APP_CONFIG } from '../config/config.module';

/**
 * Keyed hash (HMAC-SHA256, hex) for values that must be matched but not stored, chiefly the father's CNIC for sibling linking.
 * A plain hash of a 13-digit number can be brute-forced; the secret key prevents that. Changing FIELD_HASH_KEY breaks every
 * stored link, so it is not rotated casually (re-hash all rows from the decrypted CNIC if it ever must change).
 */
@Injectable()
export class HashService {
  private readonly key: Buffer;
  constructor(@Inject(APP_CONFIG) cfg: AppConfig) { this.key = cfg.hashKey; }

  /** `purpose` separates uses of the same value so hashes from one column cannot be matched against another. */
  hmac(purpose: string, value: string): string {
    return createHmac('sha256', this.key).update(purpose).update('\0').update(value).digest('hex');
  }

  /** Digits only, exactly 13, or null. */
  normalizeCnic(cnic: string): string | null {
    const d = String(cnic).replace(/\D/g, '');
    return d.length === 13 ? d : null;
  }

  /** null when the CNIC is not 13 digits. */
  cnicHash(cnic: string): string | null {
    const n = this.normalizeCnic(cnic);
    return n ? this.hmac('cnic', n) : null;
  }
}
