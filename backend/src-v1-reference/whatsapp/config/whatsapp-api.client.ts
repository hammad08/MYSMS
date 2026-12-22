export const WHATSAPP_API_CLIENT = Symbol('WHATSAPP_API_CLIENT');

export interface MetaTemplateComponent { type: string; format?: string; text?: string }
export interface MetaTemplate {
  name: string;
  language: string;
  /** Meta status as returned, e.g. APPROVED, PENDING, REJECTED, PAUSED, DISABLED. */
  status: string;
  components?: MetaTemplateComponent[];
}

export interface WhatsAppApiClient {
  /** GET /{waba_id}/message_templates, following pagination. */
  listTemplates(args: { wabaId: string; accessToken: string }): Promise<MetaTemplate[]>;
}

/** Real implementation over fetch. Never used by tests. Errors never include the token. */
export class FetchWhatsAppApiClient implements WhatsAppApiClient {
  constructor(private readonly base: string = process.env.WHATSAPP_API_BASE ?? 'https://graph.facebook.com/v20.0') {}

  async listTemplates({ wabaId, accessToken }: { wabaId: string; accessToken: string }): Promise<MetaTemplate[]> {
    const out: MetaTemplate[] = [];
    let url: string | undefined = `${this.base}/${encodeURIComponent(wabaId)}/message_templates?fields=name,language,status,components&limit=100`;
    for (let page = 0; url && page < 50; page++) {
      const res: Response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
      if (!res.ok) throw new Error(`Meta Graph API responded ${res.status}`);
      const body = (await res.json()) as { data?: MetaTemplate[]; paging?: { next?: string } };
      out.push(...(body.data ?? []));
      const next = body.paging?.next;
      // Only follow pagination links on the same host so the bearer token cannot leak elsewhere.
      url = next && new URL(next).host === new URL(this.base).host ? next : undefined;
    }
    return out;
  }
}
