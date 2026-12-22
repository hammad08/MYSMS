import { Inject, Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import { TenantTx } from '../tenancy/tenant-tx';
import type { Tx } from '../tenancy/prisma-client';
import { MetaApiError, META_CLIENT, MetaClient } from './meta/meta-client';
import { PlatformConfigService } from './platform-config.service';
import { TemplateCreateDto, TemplatePatchDto } from './platform.dto';
import { DEFAULT_TEMPLATE_TEXT, placeholderStats, TEMPLATES, variableProblems } from './templates.registry';

export interface TemplateRow {
  id: string; name: string; language: 'en' | 'ur'; category: string; status: string; variable_count: number; header_type: string;
  body: string | null; footer: string | null; sample_values: string[]; meta_template_id: string | null; rejection_reason: string | null; updated_at: Date;
}
const COLS = `id, name, language, category, status, variable_count, header_type, body, footer, sample_values, meta_template_id, rejection_reason, updated_at`;
const view = (r: TemplateRow) => ({ ...r, updated_at: new Date(r.updated_at).toISOString() });

/** Maps Meta's status words to ours. */
export function mapRemoteStatus(s: string): string {
  const v = s.toLowerCase();
  if (v === 'approved') return 'approved';
  if (v === 'rejected') return 'rejected';
  if (v === 'paused') return 'paused';
  if (v === 'disabled') return 'disabled';
  return 'pending';
}

@Injectable()
export class TemplatesService {
  constructor(
    private readonly tenant: TenantTx, private readonly config: PlatformConfigService,
    @Inject(META_CLIENT) private readonly meta: MetaClient,
  ) {}

  list() {
    return this.tenant.run(async (db) => ({ data: (await db.$queryRawUnsafe<TemplateRow[]>(`SELECT ${COLS} FROM whatsapp_templates ORDER BY name, language`)).map(view) }));
  }

  private checkBody(name: string, body: string | null | undefined, variableCount?: number) {
    const spec = TEMPLATES[name];
    if (variableCount !== undefined && variableCount !== spec.variableCount) {
      throw ApiError.validation([{ field: 'variable_count', code: 'wrong_variable_count', message: `${name} takes ${spec.variableCount} variables, not ${variableCount}` }]);
    }
    if (body) {
      const s = placeholderStats(body);
      if (s.count !== spec.variableCount || !s.contiguous) {
        throw ApiError.validation([{ field: 'body', code: 'wrong_variable_count', message: `Body must use {{1}} to {{${spec.variableCount}}} exactly once or more, in order, with no gaps (found ${s.count})` }]);
      }
    }
  }

  private checkSamples(name: string, samples: string[] | undefined) {
    if (!samples || samples.length === 0) return;
    const problems = variableProblems(samples, TEMPLATES[name].variableCount);
    if (problems.length) throw ApiError.validation(problems.map((message) => ({ field: 'sample_values', code: 'invalid_variables', message })));
  }

  create(dto: TemplateCreateDto) {
    this.checkBody(dto.name, dto.body, dto.variable_count);
    this.checkSamples(dto.name, dto.sample_values);
    return this.tenant.run(async (db) => {
      const exists = await db.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM whatsapp_templates WHERE name = $1 AND language = $2`, dto.name, dto.language);
      if (exists.length) throw ApiError.conflict(`Template ${dto.name} (${dto.language}) already exists; edit it instead`);
      const spec = TEMPLATES[dto.name];
      const rows = await db.$queryRawUnsafe<TemplateRow[]>(
        `INSERT INTO whatsapp_templates (name, language, category, variable_count, header_type, body, footer, sample_values)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) RETURNING ${COLS}`,
        dto.name, dto.language, dto.category ?? 'UTILITY', spec.variableCount, spec.header, dto.body ?? null, dto.footer ?? null, JSON.stringify(dto.sample_values ?? []));
      return view(rows[0]);
    });
  }

  async patch(id: string, dto: TemplatePatchDto) {
    return this.tenant.run(async (db) => {
      const cur = (await db.$queryRawUnsafe<TemplateRow[]>(`SELECT ${COLS} FROM whatsapp_templates WHERE id = $1::uuid`, id))[0];
      if (!cur) throw ApiError.notFound('Template not found');
      if (dto.body !== undefined) {
        if (!['draft', 'rejected'].includes(cur.status)) throw ApiError.conflict('Only a draft or rejected template can have its text edited (Meta locks approved text)');
        this.checkBody(cur.name, dto.body);
      }
      this.checkSamples(cur.name, dto.sample_values);
      const rows = await db.$queryRawUnsafe<TemplateRow[]>(
        `UPDATE whatsapp_templates SET body = COALESCE($2, body), footer = COALESCE($3, footer), sample_values = COALESCE($4::jsonb, sample_values),
           status = COALESCE($5, status), rejection_reason = COALESCE($6, rejection_reason), meta_template_id = COALESCE($7, meta_template_id)
         WHERE id = $1::uuid RETURNING ${COLS}`,
        id, dto.body ?? null, dto.footer ?? null, dto.sample_values ? JSON.stringify(dto.sample_values) : null, dto.status ?? null, dto.rejection_reason ?? null, dto.meta_template_id ?? null);
      return view(rows[0]);
    });
  }

  async submit(id: string) {
    return this.tenant.run(async (db) => {
      const t = (await db.$queryRawUnsafe<TemplateRow[]>(`SELECT ${COLS} FROM whatsapp_templates WHERE id = $1::uuid FOR UPDATE`, id))[0];
      if (!t) throw ApiError.notFound('Template not found');
      if (!['draft', 'rejected'].includes(t.status)) throw ApiError.conflict(`A ${t.status} template cannot be submitted`);
      const text = DEFAULT_TEMPLATE_TEXT[t.name]?.[t.language];
      const body = t.body ?? text?.body;
      const samples = t.sample_values.length ? t.sample_values : text?.samples ?? [];
      if (!body) throw ApiError.validation([{ field: 'body', code: 'required', message: 'Template has no body text' }]);
      this.checkBody(t.name, body);
      this.checkSamples(t.name, samples);
      const { creds } = await this.config.load(db);
      if (!creds) throw ApiError.conflict('WhatsApp platform configuration is incomplete');
      try {
        const r = await this.meta.createTemplate(creds, {
          name: t.name, language: t.language, category: t.category, body, footer: t.footer ?? text?.footer ?? null,
          headerDocument: t.header_type === 'document', samples,
        });
        const rows = await db.$queryRawUnsafe<TemplateRow[]>(
          `UPDATE whatsapp_templates SET status = $2, meta_template_id = $3, body = $4, rejection_reason = NULL WHERE id = $1::uuid RETURNING ${COLS}`,
          id, mapRemoteStatus(r.status), r.id || null, body);
        return view(rows[0]);
      } catch (e) {
        if (e instanceof MetaApiError) throw ApiError.upstream(`Meta refused the template: ${e.message}`);
        throw e;
      }
    });
  }

  /** Pulls approval states from Meta into our rows (matching on name + language). */
  async sync() {
    return this.tenant.run(async (db) => {
      const { creds } = await this.config.load(db);
      if (!creds) throw ApiError.conflict('WhatsApp platform configuration is incomplete');
      let remote;
      try { remote = await this.meta.listTemplates(creds); } catch (e) {
        if (e instanceof MetaApiError) throw ApiError.upstream(`Could not read templates from Meta: ${e.message}`);
        throw e;
      }
      let updated = 0;
      for (const r of remote) {
        const lang = r.language.slice(0, 2);
        if (!TEMPLATES[r.name] || (lang !== 'en' && lang !== 'ur')) continue;
        const n = await db.$executeRawUnsafe(
          `UPDATE whatsapp_templates SET status = $3, meta_template_id = $4, rejection_reason = $5
           WHERE name = $1 AND language = $2 AND (status <> $3 OR meta_template_id IS DISTINCT FROM $4 OR rejection_reason IS DISTINCT FROM $5)`,
          r.name, lang, mapRemoteStatus(r.status), r.id, r.rejectedReason ?? null);
        updated += Number(n);
      }
      return { checked: remote.length, updated, ...(await this.list()) };
    });
  }

  /** For the worker: is this template usable right now? */
  async statusOf(db: Tx, name: string, language: string): Promise<string | null> {
    const r = await db.$queryRawUnsafe<{ status: string }[]>(`SELECT status FROM whatsapp_templates WHERE name = $1 AND language = $2`, name, language);
    return r[0]?.status ?? null;
  }
}
