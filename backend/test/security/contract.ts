import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { readFileSync } from 'fs';
import { load } from 'js-yaml';
import { join } from 'path';

const doc = load(readFileSync(join(__dirname, '..', '..', '..', 'openapi', 'openapi.yaml'), 'utf8')) as any;
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ $id: 'api', components: doc.components });
const point = (s: unknown): unknown => JSON.parse(JSON.stringify(s).replace(/"#\/components/g, '"api#/components'));
const deref = (o: any) => (o?.$ref ? o.$ref.split('/').slice(1).reduce((d: any, k: string) => d[k], doc) : o);

const shape = (p: string) => p.replace(/\{\w+\}|:\w+/g, '*');
const operation = (method: string, path: string) => doc.paths[Object.keys(doc.paths).find((p) => shape(p) === shape(path)) ?? '']?.[method.toLowerCase()];
const errorsOf = (schema: unknown, value: unknown): string[] => {
  const ok = ajv.compile(point(schema) as object);
  return ok(value) ? [] : [...new Set(ok.errors!.map((e) => `${e.instancePath.replace(/\/\d+/g, '/*') || '(top)'} ${e.message}${e.params.additionalProperty ? ` (${e.params.additionalProperty})` : ''}${e.params.allowedValues ? ` (${e.params.allowedValues})` : ''}`))];
};

/** The same for a request the server accepted: its body and its query names. */
export function requestProblems(method: string, path: string, url: string, body: unknown): string[] {
  const op = operation(method, path); if (!op) return [];
  const names = (op.parameters ?? []).map(deref).filter((p: any) => p.in === 'query').map((p: any) => p.name);
  const query = [...new URLSearchParams(url.split('?')[1] ?? '').keys()].filter((n) => !names.includes(n)).map((n) => `query ${n} is not in the contract`);
  const schema = deref(op.requestBody)?.content?.['application/json']?.schema;
  return [...query, ...(body === undefined ? [] : schema ? errorsOf(schema, body).map((e) => `request ${e}`) : ['the contract has no request body'])];
}

/** What is wrong with this answer according to openapi.yaml, or [] when it matches. `path` uses :id for a parameter. */
export function contractProblems(method: string, path: string, res: { status: number; body: unknown; headers: Record<string, string>; text?: string }): string[] {
  const op = operation(method, path);
  if (!op) return ['is not in the contract'];
  const r = deref(op.responses[String(res.status)] ?? op.responses.default);
  if (!r) return [`answers ${res.status}, which the contract does not list`];
  if (!r.content) return res.text ? ['has a body, but the contract says none'] : [];
  const [type, media] = Object.entries<any>(r.content)[0];
  if (!String(res.headers['content-type'] ?? '').startsWith(type)) return [`is ${res.headers['content-type']}, not ${type}`];
  if (type !== 'application/json') return [];
  return errorsOf(media.schema, res.body);
}
