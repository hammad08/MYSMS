import { createHmac, randomUUID } from 'crypto';
import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { AddressInfo } from 'net';

/**
 * A stand-in for Meta's Graph API and webhook sender. Tests point HttpMetaClient at `fake.url`; nothing here talks to the
 * internet. It records every request, can be told to fail the next sends, and builds correctly signed webhook payloads.
 *
 *   const fake = await FakeMeta.start();
 *   fake.failNext('rate_limit', 2);            // the next two sends answer 429 / code 130429
 *   fake.failFor('+923001234567', 'invalid_number');  // every send to that number fails permanently
 *   const { body, signature } = fake.statusWebhook(secret, id, 'delivered');
 */
export type FailureKind = 'rate_limit' | 'invalid_number' | 'server_error' | 'vague_error' | 'auth' | 'template_not_approved' | 'media_error';
/** Meta accepts the message but the caller never gets a usable answer. */
export type LostAnswer = 'dropped' | 'hang' | 'bad_gateway' | 'no_id';

export interface RecordedRequest {
  method: string;
  path: string;
  /** Lower-cased header names. */
  headers: Record<string, string | undefined>;
  /** Parsed JSON, or { multipart: true, filename, size, fields } for uploads. */
  body: any;
}

const FAILURES: Record<FailureKind, { status: number; error: Record<string, unknown>; headers?: Record<string, string> }> = {
  rate_limit: { status: 429, error: { message: '(#130429) Rate limit hit', type: 'OAuthException', code: 130429, fbtrace_id: 'FAKE' }, headers: { 'retry-after': '1' } },
  invalid_number: { status: 400, error: { message: 'Message undeliverable', type: 'OAuthException', code: 131026, error_data: { details: 'Message undeliverable' }, fbtrace_id: 'FAKE' } },
  server_error: { status: 503, error: { message: 'Service unavailable', type: 'OAuthException', code: 131016, fbtrace_id: 'FAKE' } },
  vague_error: { status: 500, error: { message: 'Something went wrong', type: 'OAuthException', code: 131000, fbtrace_id: 'FAKE' } },
  auth: { status: 401, error: { message: 'Error validating access token', type: 'OAuthException', code: 190, fbtrace_id: 'FAKE' } },
  template_not_approved: { status: 400, error: { message: 'Template is not approved', type: 'OAuthException', code: 132001, fbtrace_id: 'FAKE' } },
  media_error: { status: 400, error: { message: 'Media upload failed', type: 'OAuthException', code: 131053, fbtrace_id: 'FAKE' } },
};

export interface FakeTemplate { id: string; name: string; language: string; status: string; rejected_reason?: string }

export class FakeMeta {
  readonly requests: RecordedRequest[] = [];
  readonly templates: FakeTemplate[] = [];
  private readonly nextFailures: FailureKind[] = [];
  private readonly numberFailures = new Map<string, FailureKind>();
  private lostAnswer: LostAnswer | null = null;
  private seq = 0;
  private constructor(private readonly server: Server, readonly url: string) {}

  static async start(port = 0): Promise<FakeMeta> {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
    const fake = new FakeMeta(server, `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    server.on('request', (req, res) => { void fake.handle(req, res); });
    return fake;
  }

  async stop(): Promise<void> { await new Promise<void>((r) => this.server.close(() => r())); }

  // ---- behaviour
  /** The next `times` requests to the messages or media endpoints fail with this kind of error. */
  failNext(kind: FailureKind, times = 1): void { for (let i = 0; i < times; i++) this.nextFailures.push(kind); }
  /** Every message to this E.164 number fails with this error until cleared. */
  failFor(e164: string, kind: FailureKind): void { this.numberFailures.set(e164.replace(/^\+/, ''), kind); }
  /** The next message is accepted (it counts in sentMessages) but its answer is lost. */
  loseNextAnswer(kind: LostAnswer): void { this.lostAnswer = kind; }
  clearFailures(): void { this.nextFailures.length = 0; this.numberFailures.clear(); this.lostAnswer = null; }
  reset(): void { this.clearFailures(); this.requests.length = 0; }

  // ---- inspection
  sentMessages(): { to: string; template: string; language: string; params: string[]; documentId?: string; documentFilename?: string; id: string }[] {
    return this.requests.filter((r) => r.method === 'POST' && /\/messages$/.test(r.path) && r.body?.__ok).map((r) => {
      const comps: any[] = r.body.template?.components ?? [];
      return {
        to: r.body.to, template: r.body.template?.name, language: r.body.template?.language?.code, id: r.body.__ok,
        params: (comps.find((c) => c.type === 'body')?.parameters ?? []).map((p: any) => p.text),
        documentId: comps.find((c) => c.type === 'header')?.parameters?.[0]?.document?.id,
        documentFilename: comps.find((c) => c.type === 'header')?.parameters?.[0]?.document?.filename,
      };
    });
  }
  sendAttempts(): RecordedRequest[] { return this.requests.filter((r) => r.method === 'POST' && /\/messages$/.test(r.path)); }
  uploads(): RecordedRequest[] { return this.requests.filter((r) => r.method === 'POST' && /\/media$/.test(r.path)); }
  /** Id of the n-th message the fake accepted. */
  messageId(n: number): string { return this.sentMessages()[n].id; }

  // ---- webhook payloads (Meta -> our API). Post `body` with header X-Hub-Signature-256: `signature`.
  sign(secret: string, rawBody: string): string { return 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex'); }

  private envelope(value: Record<string, unknown>): string {
    return JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '100', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '15550000000', phone_number_id: '1234567890' }, ...value } }] }] });
  }
  statusWebhook(secret: string, messageId: string, status: 'sent' | 'delivered' | 'read' | 'failed', error?: { code: number; title: string }, callbackData?: string): { body: string; signature: string } {
    const st: Record<string, unknown> = { id: messageId, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: '923001234567' };
    if (error) st.errors = [error];
    if (callbackData) st.biz_opaque_callback_data = callbackData;
    const body = this.envelope({ statuses: [st] });
    return { body, signature: this.sign(secret, body) };
  }
  inboundTextWebhook(secret: string, fromE164: string, text: string): { body: string; signature: string } {
    const body = this.envelope({ contacts: [{ wa_id: fromE164.replace(/^\+/, ''), profile: { name: 'Parent' } }], messages: [{ from: fromE164.replace(/^\+/, ''), id: `wamid.IN${++this.seq}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }] });
    return { body, signature: this.sign(secret, body) };
  }
  /** Real HTTP delivery to a running API (when a spec listens on a port). */
  async deliver(url: string, hook: { body: string; signature: string }): Promise<number> {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': hook.signature }, body: hook.body });
    return r.status;
  }

  // ---- template helpers
  setTemplateStatus(name: string, language: string, status: string, rejected_reason?: string): void {
    const t = this.templates.find((x) => x.name === name && x.language === language);
    if (t) { t.status = status; t.rejected_reason = rejected_reason; }
  }

  // ---- server
  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks);
    const url = new URL(req.url ?? '/', this.url);
    const ctype = String(req.headers['content-type'] ?? '');
    const rec: RecordedRequest = { method: req.method ?? 'GET', path: url.pathname, headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v])), body: undefined };
    if (ctype.startsWith('multipart/form-data')) {
      const text = raw.toString('latin1');
      rec.body = { multipart: true, size: raw.length, filename: /filename="([^"]*)"/.exec(text)?.[1], fields: Object.fromEntries([...text.matchAll(/name="([a-z_]+)"\r\n\r\n([^\r]*)\r\n/g)].map((m) => [m[1], m[2]])) };
    } else if (raw.length) {
      try { rec.body = JSON.parse(raw.toString('utf8')); } catch { rec.body = { invalid: true }; }
    }
    this.requests.push(rec);
    const send = (status: number, json: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(json));
    };
    const fail = (kind: FailureKind) => { const f = FAILURES[kind]; send(f.status, { error: f.error }, f.headers); };

    const p = url.pathname;
    if (!/^Bearer \S+$/.test(String(req.headers.authorization ?? ''))) return send(401, { error: FAILURES.auth.error });
    if (req.method === 'POST' && /\/media$/.test(p)) {
      const k = this.nextFailures.shift();
      if (k) return fail(k);
      return send(200, { id: `media-${++this.seq}` });
    }
    if (req.method === 'POST' && /\/messages$/.test(p)) {
      const to = String(rec.body?.to ?? '');
      const k = this.numberFailures.get(to) ?? this.nextFailures.shift();
      if (k) return fail(k);
      const id = `wamid.FAKE${++this.seq}${randomUUID().slice(0, 8)}`;
      rec.body.__ok = id; // marks accepted sends for sentMessages()
      const lost = this.lostAnswer; this.lostAnswer = null;
      if (lost === 'dropped') { req.socket.destroy(); return; }
      if (lost === 'hang') return; // the caller times out
      if (lost === 'bad_gateway') { res.writeHead(502, { 'content-type': 'text/html' }); res.end('<html>Bad gateway</html>'); return; }
      if (lost === 'no_id') return send(200, {});
      return send(200, { messaging_product: 'whatsapp', contacts: [{ input: to, wa_id: to }], messages: [{ id }] });
    }
    if (req.method === 'POST' && /\/message_templates$/.test(p)) {
      const t: FakeTemplate = { id: `tpl-${++this.seq}`, name: rec.body?.name, language: rec.body?.language, status: 'PENDING' };
      this.templates.push(t);
      return send(200, { id: t.id, status: 'PENDING', category: rec.body?.category });
    }
    if (req.method === 'GET' && /\/message_templates$/.test(p)) return send(200, { data: this.templates });
    return send(404, { error: { message: 'Unknown route', code: 100 } });
  }
}
