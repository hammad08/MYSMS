import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../auth/prisma.service';
import { conflict, notFound, validation } from '../../auth/errors';
import { CryptoService } from './crypto.service';
import { MetaTemplate, WHATSAPP_API_CLIENT, WhatsAppApiClient } from './whatsapp-api.client';
import { WhatsappSettingsUpdateDto } from './whatsapp-config.dto';

export type Purpose = 'result' | 'notice' | 'diary';
type TplStatus = 'pending' | 'approved' | 'rejected';

/** At most the last 4 characters, and nothing when the value is too short for that to be safe. */
export function maskSecret(v: string | null | undefined): string | null {
  if (!v || v.length < 12) return null;
  return `****${v.slice(-4)}`;
}

export function mapStatus(s: string): TplStatus {
  const u = (s ?? '').toUpperCase();
  if (u === 'APPROVED') return 'approved';
  if (u === 'REJECTED' || u === 'DISABLED') return 'rejected';
  return 'pending';
}

export function extractVariables(components: MetaTemplate['components']): Record<string, unknown> {
  const out: Record<string, { count: number }> = {};
  for (const c of components ?? []) {
    if (!c.text) continue;
    const nums = new Set([...c.text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]));
    out[c.type.toLowerCase()] = { count: nums.size };
  }
  return { components: out };
}

function guessPurpose(name: string): Purpose {
  const n = name.toLowerCase();
  if (n.includes('result') || n.includes('report')) return 'result';
  if (n.includes('diary') || n.includes('homework')) return 'diary';
  return 'notice';
}

@Injectable()
export class WhatsappConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    @Inject(WHATSAPP_API_CLIENT) private readonly api: WhatsAppApiClient,
  ) {}

  private view(row: any | null) {
    const safeMask = (enc?: string | null) => {
      if (!enc) return null;
      try { return maskSecret(this.crypto.decrypt(enc)); } catch { return null; }
    };
    const has = (v?: string | null) => !!v;
    return {
      phone_number_id: row?.phone_number_id ?? null,
      waba_id: row?.waba_id ?? null,
      has_access_token: has(row?.access_token_encrypted),
      has_webhook_secret: has(row?.webhook_secret_encrypted),
      has_verify_token: has(row?.verify_token),
      access_token_masked: safeMask(row?.access_token_encrypted),
      webhook_secret_masked: safeMask(row?.webhook_secret_encrypted),
      verify_token_masked: safeMask(row?.verify_token),
      // OpenAPI-compatible flags
      access_token_set: has(row?.access_token_encrypted),
      webhook_secret_set: has(row?.webhook_secret_encrypted),
      verify_token_set: has(row?.verify_token),
      updated_at: row?.updated_at ?? null,
    };
  }

  async get() {
    return this.view(await this.prisma.whatsappConfig.findFirst());
  }

  async put(b: WhatsappSettingsUpdateDto) {
    const existing = await this.prisma.whatsappConfig.findFirst();
    const data: Record<string, string> = {};
    if (b.phone_number_id !== undefined) data.phone_number_id = b.phone_number_id;
    if (b.waba_id !== undefined) data.waba_id = b.waba_id;
    if (b.access_token !== undefined) data.access_token_encrypted = this.crypto.encrypt(b.access_token);
    if (b.webhook_secret !== undefined) data.webhook_secret_encrypted = this.crypto.encrypt(b.webhook_secret);
    // verify_token is stored encrypted in the existing verify_token column (webhook handler must decrypt).
    if (b.verify_token !== undefined) data.verify_token = this.crypto.encrypt(b.verify_token);
    if (!Object.keys(data).length) throw validation('Nothing to update', [{ field: 'body', message: 'at least one field is required' }]);
    if (existing) {
      return this.view(await this.prisma.whatsappConfig.update({ where: { id: existing.id }, data }));
    }
    const required = ['phone_number_id', 'waba_id', 'access_token_encrypted', 'webhook_secret_encrypted', 'verify_token'];
    const missing = required.filter((k) => !data[k]);
    if (missing.length) {
      throw validation('Initial configuration needs every field', missing.map((f) => ({ field: f.replace('_encrypted', ''), message: 'required for first setup' })));
    }
    return this.view(await this.prisma.whatsappConfig.create({ data: data as never }));
  }

  async listTemplates(purpose?: Purpose) {
    return this.prisma.whatsappTemplate.findMany({
      where: purpose ? { purpose, status: 'approved' } : {},
      orderBy: [{ name: 'asc' }, { language: 'asc' }],
    });
  }

  async syncTemplates() {
    const cfg = await this.prisma.whatsappConfig.findFirst();
    if (!cfg) throw validation('WhatsApp is not configured', [{ field: 'waba_id', message: 'configure WhatsApp first' }]);
    const accessToken = this.crypto.decrypt(cfg.access_token_encrypted);
    const remote = await this.api.listTemplates({ wabaId: cfg.waba_id, accessToken });
    for (const t of remote) {
      const status = mapStatus(t.status);
      const variables_schema = extractVariables(t.components) as never;
      // purpose is never overwritten on update: it is the admin's selection.
      await this.prisma.whatsappTemplate.upsert({
        where: { name_language: { name: t.name, language: t.language } },
        update: { status, variables_schema },
        create: { name: t.name, language: t.language, status, variables_schema, purpose: guessPurpose(t.name) },
      });
    }
    return this.listTemplates();
  }

  /** Throws unless the template exists and is approved. Reusable by the send modules. */
  async assertSelectable(id: string) {
    const t = await this.prisma.whatsappTemplate.findUnique({ where: { id } });
    if (!t) throw notFound('Template not found');
    if (t.status !== 'approved') throw conflict(`Template is ${t.status}; only approved templates can be selected`);
    return t;
  }

  async selectForPurpose(id: string, purpose: Purpose) {
    await this.assertSelectable(id);
    return this.prisma.whatsappTemplate.update({ where: { id }, data: { purpose } });
  }
}
