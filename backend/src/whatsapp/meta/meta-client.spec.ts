import { FakeMeta } from '../../../test/fake-meta';
import { parseGraphError, scrub } from './classify';
import { HttpMetaClient, templateComponents } from './http-meta-client';
import { MetaApiError, MetaCredentials } from './meta-client';

const creds: MetaCredentials = { phoneNumberId: '1234567890', wabaId: '9876543210', accessToken: 'EAAGsecretTokenValue1234567890', apiVersion: 'v21.0' };
let fake: FakeMeta; let client: HttpMetaClient;
beforeAll(async () => { fake = await FakeMeta.start(); client = new HttpMetaClient({ baseUrl: fake.url, timeoutMs: 2000 }); });
afterAll(() => fake.stop());
beforeEach(() => fake.reset());

const send = () => client.sendTemplate(creds, { to: '+923001234567', templateName: 'school_notice', language: 'en', variables: ['a', 'b', 'c'] });

describe('HttpMetaClient against the fake', () => {
  it('sends the Graph request shape (no plus in the number, ordered body parameters, document header)', async () => {
    const r = await client.sendTemplate(creds, { to: '+923001234567', templateName: 'result_report', language: 'ur', variables: ['x', 'y'], document: { mediaId: 'm1', filename: 'r.pdf' } });
    expect(r.messageId).toMatch(/^wamid\./);
    const req = fake.requests.at(-1)!;
    expect(req.path).toBe('/v21.0/1234567890/messages');
    expect(req.body).toMatchObject({ messaging_product: 'whatsapp', to: '923001234567', type: 'template', template: { name: 'result_report', language: { code: 'ur' } } });
    expect(templateComponents({ variables: ['x'], document: { mediaId: 'm1', filename: 'r.pdf' } })).toEqual([
      { type: 'header', parameters: [{ type: 'document', document: { id: 'm1', filename: 'r.pdf' } }] }, { type: 'body', parameters: [{ type: 'text', text: 'x' }] }]);
  });

  it('uploads media as multipart and returns the id', async () => {
    const r = await client.uploadMedia(creds, { data: Buffer.from('%PDF-1.4'), filename: 'a.pdf', mimeType: 'application/pdf' });
    expect(r.mediaId).toMatch(/^media-/);
    expect(fake.requests.at(-1)!.body).toMatchObject({ multipart: true, filename: 'a.pdf' });
  });

  it('a vague server error on an upload is still retryable: repeating an upload reaches no parent', async () => {
    fake.failNext('vague_error');
    expect(await client.uploadMedia(creds, { data: Buffer.from('x'), filename: 'a.pdf', mimeType: 'application/pdf' }).catch((x) => x)).toMatchObject({ code: 'SERVER_ERROR', retryable: true });
  });

  it.each([
    ['rate_limit', 'RATE_LIMITED', true], ['server_error', 'SERVER_ERROR', true], ['invalid_number', 'INVALID_NUMBER', false],
    ['vague_error', 'DELIVERY_UNKNOWN', false], ['auth', 'AUTH_ERROR', false], ['template_not_approved', 'TEMPLATE_NOT_APPROVED', false],
  ] as const)('classifies %s as %s (retryable=%s)', async (kind, code, retryable) => {
    fake.failNext(kind);
    const e = await send().catch((x) => x);
    expect(e).toBeInstanceOf(MetaApiError);
    expect(e).toMatchObject({ code, retryable });
    expect(String(e.message)).not.toContain(creds.accessToken);
  });

  it('reads Retry-After on a rate limit and treats an unreachable server as retryable', async () => {
    fake.failNext('rate_limit');
    expect(await send().catch((x) => x)).toMatchObject({ retryAfterMs: 1000 });
    const gone = await FakeMeta.start(); await gone.stop(); // a port nobody listens on: connection refused, so nothing was sent
    const dead = new HttpMetaClient({ baseUrl: gone.url, timeoutMs: 500 });
    expect(await dead.sendTemplate(creds, { to: '+923001234567', templateName: 'x', language: 'en', variables: [] }).catch((x) => x)).toMatchObject({ code: 'NETWORK_ERROR', retryable: true });
  });
});

describe('a send whose answer is lost', () => {
  it.each(['dropped', 'hang', 'bad_gateway', 'no_id'] as const)('%s is DELIVERY_UNKNOWN and not retryable, because Meta may have accepted it', async (kind) => {
    const quick = new HttpMetaClient({ baseUrl: fake.url, timeoutMs: 300 });
    fake.loseNextAnswer(kind);
    const e = await quick.sendTemplate(creds, { to: '+923001234567', templateName: 'x', language: 'en', variables: [] }).catch((x) => x);
    expect(e).toMatchObject({ code: 'DELIVERY_UNKNOWN', retryable: false });
    expect(fake.sentMessages()).toHaveLength(1);
  });
});

describe('error parsing', () => {
  it('scrubs tokens, bearer strings and phone numbers from messages', () => {
    const m = scrub('failed for +923001234567 with Bearer abc.def and EAAGabcdefghijkl12345 and tok123', 'tok123');
    for (const bad of ['923001234567', 'abc.def', 'EAAGabcdefghijkl12345', 'tok123']) expect(m).not.toContain(bad);
  });
  it('an unknown 4xx is permanent, an unknown 5xx is retryable', () => {
    expect(parseGraphError(400, { error: { code: 999999, message: 'x' } }).retryable).toBe(false);
    expect(parseGraphError(503, {}).retryable).toBe(true);
    expect(parseGraphError(undefined, null).code).toBe('NETWORK_ERROR');
  });
});
