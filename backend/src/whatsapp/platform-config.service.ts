import { Injectable } from '@nestjs/common';
import { FieldEncryptionService } from '../common/crypto/field-encryption.service';
import { SystemTx } from '../tenancy/system-tx';
import { TenantTx } from '../tenancy/tenant-tx';
import type { Tx } from '../tenancy/prisma-client';
import { MetaCredentials } from './meta/meta-client';
import { PlatformConfigDto } from './platform.dto';

/** AAD binds each ciphertext to its column, so one secret cannot be pasted into another field. */
export const AAD = { accessToken: 'whatsapp.access_token', appSecret: 'whatsapp.app_secret', verifyToken: 'whatsapp.verify_token' } as const;

export interface ConfigRow {
  phone_number_id: string | null; waba_id: string | null; access_token_enc: string | null; app_secret_enc: string | null;
  verify_token_enc: string | null; api_version: string; send_rate_per_sec: number; updated_at: Date | null;
}

export interface PublicConfig {
  phone_number_id: string | null; waba_id: string | null; api_version: string; send_rate_per_sec: number;
  has_access_token: boolean; has_app_secret: boolean; has_verify_token: boolean; configured: boolean; updated_at: string | null;
}

export function toPublic(r: ConfigRow | undefined): PublicConfig {
  const hasToken = !!r?.access_token_enc;
  return {
    phone_number_id: r?.phone_number_id ?? null, waba_id: r?.waba_id ?? null, api_version: r?.api_version ?? 'v21.0',
    send_rate_per_sec: r?.send_rate_per_sec ?? 10,
    has_access_token: hasToken, has_app_secret: !!r?.app_secret_enc, has_verify_token: !!r?.verify_token_enc,
    configured: hasToken && !!r?.phone_number_id, updated_at: r?.updated_at ? new Date(r.updated_at).toISOString() : null,
  };
}

/**
 * Platform WhatsApp settings (one row for all schools). Secrets are encrypted at rest, accepted write-only and never returned.
 * The API path uses TenantTx (role super_admin); the worker and webhook use the *System methods (role system).
 */
@Injectable()
export class PlatformConfigService {
  constructor(private readonly tenant: TenantTx, private readonly system: SystemTx, private readonly enc: FieldEncryptionService) {}

  private async row(db: Tx): Promise<ConfigRow | undefined> {
    const rows = await db.$queryRawUnsafe<ConfigRow[]>(`SELECT phone_number_id, waba_id, access_token_enc, app_secret_enc, verify_token_enc, api_version, send_rate_per_sec, updated_at FROM whatsapp_platform_config WHERE id`);
    return rows[0];
  }

  get(): Promise<PublicConfig> {
    return this.tenant.run(async (db) => toPublic(await this.row(db)));
  }

  async put(dto: PlatformConfigDto): Promise<PublicConfig> {
    return this.tenant.run(async (db) => {
      const cur = await this.row(db);
      const next = {
        phone_number_id: dto.phone_number_id ?? cur?.phone_number_id ?? null,
        waba_id: dto.waba_id ?? cur?.waba_id ?? null,
        access_token_enc: dto.access_token ? this.enc.encrypt(dto.access_token, AAD.accessToken) : cur?.access_token_enc ?? null,
        app_secret_enc: dto.app_secret ? this.enc.encrypt(dto.app_secret, AAD.appSecret) : cur?.app_secret_enc ?? null,
        verify_token_enc: dto.verify_token ? this.enc.encrypt(dto.verify_token, AAD.verifyToken) : cur?.verify_token_enc ?? null,
        api_version: dto.api_version ?? cur?.api_version ?? 'v21.0',
        send_rate_per_sec: dto.send_rate_per_sec ?? cur?.send_rate_per_sec ?? 10,
      };
      await db.$executeRawUnsafe(
        `INSERT INTO whatsapp_platform_config (id, phone_number_id, waba_id, access_token_enc, app_secret_enc, verify_token_enc, api_version, send_rate_per_sec)
         VALUES (true, $1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET phone_number_id = EXCLUDED.phone_number_id, waba_id = EXCLUDED.waba_id, access_token_enc = EXCLUDED.access_token_enc,
           app_secret_enc = EXCLUDED.app_secret_enc, verify_token_enc = EXCLUDED.verify_token_enc, api_version = EXCLUDED.api_version, send_rate_per_sec = EXCLUDED.send_rate_per_sec`,
        next.phone_number_id, next.waba_id, next.access_token_enc, next.app_secret_enc, next.verify_token_enc, next.api_version, next.send_rate_per_sec);
      return toPublic(await this.row(db));
    });
  }

  /** Decrypted credentials for the worker and for template calls. Never log or return the result. */
  credentialsFrom(r: ConfigRow | undefined): MetaCredentials | null {
    if (!r?.access_token_enc || !r.phone_number_id) return null;
    return { phoneNumberId: r.phone_number_id, wabaId: r.waba_id, accessToken: this.enc.decrypt(r.access_token_enc, AAD.accessToken), apiVersion: r.api_version };
  }

  /** Inside a transaction the caller already opened (worker, template submit). */
  async load(db: Tx): Promise<{ creds: MetaCredentials | null; ratePerSec: number }> {
    const r = await this.row(db);
    return { creds: this.credentialsFrom(r), ratePerSec: r?.send_rate_per_sec ?? 10 };
  }

  /** Webhook: the app secret (HMAC key) or null when not configured. */
  appSecret(db: Tx): Promise<string | null> {
    return this.row(db).then((r) => (r?.app_secret_enc ? this.enc.decrypt(r.app_secret_enc, AAD.appSecret) : null));
  }

  verifyToken(db: Tx): Promise<string | null> {
    return this.row(db).then((r) => (r?.verify_token_enc ? this.enc.decrypt(r.verify_token_enc, AAD.verifyToken) : null));
  }

  withSystem<T>(fn: (db: Tx) => Promise<T>): Promise<T> { return this.system.run(fn); }
}
