import { Injectable } from '@nestjs/common';
import { parseGraphError, scrub } from './classify';
import { MetaApiError, MetaClient, MetaCredentials, RemoteTemplate, SendTemplateInput, TemplateSubmission } from './meta-client';

export const DEFAULT_GRAPH_BASE_URL = 'https://graph.facebook.com';

/** Pure functions so the request shapes can be checked without a network. */
export function templateComponents(m: { variables: string[]; document?: { mediaId: string; filename: string } }): unknown[] {
  const components: unknown[] = [];
  if (m.document) {
    components.push({ type: 'header', parameters: [{ type: 'document', document: { id: m.document.mediaId, filename: m.document.filename } }] });
  }
  if (m.variables.length) components.push({ type: 'body', parameters: m.variables.map((text) => ({ type: 'text', text })) });
  return components;
}

export function submissionComponents(t: TemplateSubmission): unknown[] {
  const out: unknown[] = [];
  if (t.headerDocument) out.push({ type: 'HEADER', format: 'DOCUMENT', example: { header_handle: [] } });
  out.push({ type: 'BODY', text: t.body, ...(t.samples.length ? { example: { body_text: [t.samples] } } : {}) });
  if (t.footer) out.push({ type: 'FOOTER', text: t.footer });
  return out;
}

/**
 * Graph API over fetch. The base URL is a constructor argument (default graph.facebook.com); tests construct it with the
 * FakeMeta server's URL. The access token goes only into the Authorization header and is scrubbed from every error.
 */
@Injectable()
export class HttpMetaClient implements MetaClient {
  constructor(private readonly opts: { baseUrl?: string; timeoutMs?: number } = {}) {}

  private url(c: MetaCredentials, path: string): string {
    return `${(this.opts.baseUrl ?? DEFAULT_GRAPH_BASE_URL).replace(/\/+$/, '')}/${c.apiVersion}/${path}`;
  }

  private async call(c: MetaCredentials, method: 'GET' | 'POST', path: string, body?: unknown, form?: FormData): Promise<any> {
    const headers: Record<string, string> = { Authorization: `Bearer ${c.accessToken}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await fetch(this.url(c, path), {
        method, headers, body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 20_000),
      });
    } catch (e) {
      throw new MetaApiError(scrub(e, c.accessToken), 'NETWORK_ERROR', true);
    }
    let json: any = null;
    try { json = await res.json(); } catch { /* not JSON */ }
    if (!res.ok) throw parseGraphError(res.status, json, c.accessToken, res.headers.get('retry-after'));
    return json;
  }

  async uploadMedia(c: MetaCredentials, f: { data: Buffer; filename: string; mimeType: string }): Promise<{ mediaId: string }> {
    const form = new FormData();
    form.set('messaging_product', 'whatsapp');
    form.set('type', f.mimeType);
    form.set('file', new Blob([new Uint8Array(f.data)], { type: f.mimeType }), f.filename);
    const r = await this.call(c, 'POST', `${c.phoneNumberId}/media`, undefined, form);
    if (typeof r?.id !== 'string') throw new MetaApiError('Media upload returned no id', 'MEDIA_ERROR', true);
    return { mediaId: r.id };
  }

  async sendTemplate(c: MetaCredentials, m: SendTemplateInput): Promise<{ messageId: string }> {
    const r = await this.call(c, 'POST', `${c.phoneNumberId}/messages`, {
      messaging_product: 'whatsapp',
      to: m.to.replace(/^\+/, ''),
      type: 'template',
      template: { name: m.templateName, language: { code: m.language }, components: templateComponents(m) },
    });
    const id = r?.messages?.[0]?.id;
    if (typeof id !== 'string') throw new MetaApiError('Send returned no message id', 'SERVER_ERROR', true);
    return { messageId: id };
  }

  async createTemplate(c: MetaCredentials, t: TemplateSubmission): Promise<{ id: string; status: string }> {
    if (!c.wabaId) throw new MetaApiError('WABA id is not configured', 'PERMANENT_ERROR', false);
    const r = await this.call(c, 'POST', `${c.wabaId}/message_templates`, {
      name: t.name, language: t.language, category: t.category, components: submissionComponents(t),
    });
    return { id: String(r?.id ?? ''), status: String(r?.status ?? 'PENDING').toLowerCase() };
  }

  async listTemplates(c: MetaCredentials): Promise<RemoteTemplate[]> {
    if (!c.wabaId) throw new MetaApiError('WABA id is not configured', 'PERMANENT_ERROR', false);
    const out: RemoteTemplate[] = [];
    let path: string | null = `${c.wabaId}/message_templates?fields=id,name,language,status,rejected_reason&limit=100`;
    for (let page = 0; path && page < 20; page++) {
      const r: any = await this.call(c, 'GET', path);
      for (const t of Array.isArray(r?.data) ? r.data : []) {
        out.push({ id: String(t.id), name: String(t.name), language: String(t.language), status: String(t.status).toLowerCase(), rejectedReason: t.rejected_reason ?? null });
      }
      const next: string | undefined = r?.paging?.next;
      path = next ? next.replace(/^https?:\/\/[^/]+\/v[0-9.]+\//, '') : null;
    }
    return out;
  }
}
