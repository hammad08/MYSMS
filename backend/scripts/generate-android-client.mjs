/**
 * Writes the Android app's API client (Kotlin models and Retrofit interfaces) from openapi/openapi.yaml.
 *   npm run android:client            writes the files
 *   npm run android:client -- --check fails when the committed files are out of date (CI)
 * Never edit the generated files by hand: change the contract and run this again.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { load } from 'js-yaml';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(root, 'android/core/network/src/main/kotlin/com/school/sms/core/network/api');
const PKG = 'com.school.sms.core.network.api';
const SKIP_TAGS = ['Webhook', 'System']; // for Meta and for monitoring, never for the app
const doc = load(readFileSync(join(root, 'openapi/openapi.yaml'), 'utf8'));
const schemas = doc.components.schemas;

const words = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).filter(Boolean);
const pascal = (s) => words(s).map((w) => w[0].toUpperCase() + w.slice(1)).join('');
const camel = (s) => { const p = pascal(s); return p[0].toLowerCase() + p.slice(1); };
const constant = (s) => { const c = words(String(s)).join('_').toUpperCase(); return /^\d/.test(c) ? `_${c}` : c; };
const KEYWORDS = new Set(['object', 'when', 'in', 'is', 'as', 'val', 'var', 'fun', 'class', 'interface', 'null', 'true', 'false', 'return', 'package', 'typealias']);
const ident = (s) => (KEYWORDS.has(s) ? `\`${s}\`` : s);
const kdoc = (text, pad = '') => (text ? `${pad}/** ${text.replace(/\*\//g, '* /').replace(/\s+/g, ' ').trim()} */\n` : '');
const refName = (s) => s.$ref?.split('/').pop();
const deref = (o) => (o?.$ref ? o.$ref.split('/').slice(1).reduce((d, k) => d[k], doc) : o);

/** Inline enums that mean the same in several places share one class. */
const SHARED = { 'M,F': 'Gender', 'PASS,FAIL': 'Outcome', 'father,mother,guardian,other': 'Relation', 'sending,completed,cancelled': 'BatchStatus', 'result_report,school_notice,school_notice_pdf,daily_diary': 'TemplateName', 'draft,pending,approved,rejected,paused,disabled': 'TemplateStatus' };
/** Names that would hide a Kotlin class. */
const RENAMED = { Error: 'ErrorBody', ErrorError: 'ErrorDetail' };
const named = (n) => RENAMED[n] ?? n;

const decls = new Map(); // Kotlin name -> source

const enumDecl = (name, values, description) => decls.set(name, `${kdoc(description)}@Serializable\nenum class ${name}(val value: String) {\n${values
  .map((v) => `    @SerialName("${v}") ${constant(v)}("${v}"),`).join('\n')}\n    ;\n\n    /** The value as the server writes it, so Retrofit can use it in a query. */\n    override fun toString(): String = value\n}\n`);

/** { type, nullable } of a schema; inline objects and enums get a class named after where they stand. */
function typeOf(s, where) {
  if (s.$ref) {
    const n = refName(s), target = schemas[n];
    if (target.type === 'object' || (target.type === 'string' && target.enum)) return { type: named(n), nullable: false };
    return typeOf(target, n); // Decimal, PhoneE164, TermNo: plain values
  }
  if (s.oneOf) {
    const rest = s.oneOf.filter((x) => x.type !== 'null');
    if (rest.length !== 1) throw new Error(`oneOf with several types at ${where}`);
    return { ...typeOf(rest[0], where), nullable: rest.length < s.oneOf.length };
  }
  const types = [].concat(s.type), nullable = types.includes('null'), type = types.find((t) => t !== 'null');
  const as = (t) => ({ type: t, nullable });
  if (type === 'array') { const e = typeOf(s.items, where.replace(/ies$/, 'y').replace(/s$/, '')); return as(`List<${e.type}${e.nullable ? '?' : ''}>`); }
  if (type === 'object') { if (!s.properties) return as('JsonObject'); dataClass(where, s); return as(named(where)); }
  if (type === 'string' && s.enum) { const values = s.enum.filter((v) => v !== null), shared = SHARED[values.join()]; enumDecl(shared ?? where, values, shared ? undefined : s.description); return as(shared ?? where); }
  if (type === 'string') return as('String');
  if (type === 'integer') return as('Int');
  if (type === 'number') return as('Double');
  if (type === 'boolean') return as('Boolean');
  throw new Error(`Unknown type at ${where}: ${JSON.stringify(s)}`);
}

/** Schemas the app sends. In these an optional field may also be sent as null, which clears it. */
const sent = new Set();
const markSent = (s) => {
  if (!s || typeof s !== 'object') return;
  if (s.$ref) { const n = refName(s); if (!sent.has(n)) { sent.add(n); markSent(schemas[n]); } return; }
  Object.values(s).forEach(markSent);
};

function dataClass(schemaName, s) {
  const name = named(schemaName), required = new Set(s.required ?? []), isSent = sent.has(schemaName);
  const fields = Object.entries(s.properties ?? {}).map(([key, p]) => {
    const { type, nullable } = typeOf(p, schemaName + pascal(key)), prop = ident(camel(key));
    let t = type + (nullable ? '?' : ''), dflt = '';
    if (!required.has(key)) { if (isSent && nullable) { t = `Clearable<${type}>?`; } else t = `${type}?`; dflt = ' = null'; }
    return `${kdoc(p.description, '    ')}    ${camel(key) === key ? '' : `@SerialName("${key}") `}val ${prop}: ${t}${dflt},`;
  });
  decls.set(name, fields.length ? `${kdoc(s.description)}@Serializable\ndata class ${name}(\n${fields.join('\n')}\n)\n` : `@Serializable\nclass ${name}\n`);
}

const operations = Object.entries(doc.paths).flatMap(([path, ms]) => Object.entries(ms).filter(([m]) => ['get', 'post', 'put', 'patch', 'delete'].includes(m)).map(([method, op]) => ({ path, method, op })))
  .filter(({ op }) => !op.tags.some((t) => SKIP_TAGS.includes(t)));
for (const { op } of operations) for (const m of Object.values(op.requestBody?.content ?? {})) markSent(m.schema);

const used = new Set();
const use = (s) => {
  if (!s || typeof s !== 'object') return;
  if (s.$ref?.includes('/schemas/')) { const n = refName(s); if (!used.has(n)) { used.add(n); use(schemas[n]); } return; }
  Object.values(s).forEach(use);
};
operations.forEach(({ op }) => use(op)); use({ $ref: '#/components/schemas/Error' });
for (const [name, s] of Object.entries(schemas)) if (used.has(name)) {
  if (s.type === 'object') dataClass(name, s); else if (s.type === 'string' && s.enum) enumDecl(name, s.enum, s.description);
}

const apis = new Map();
for (const { path, method, op } of operations) {
  const params = [];
  const all = [...(doc.paths[path].parameters ?? []), ...(op.parameters ?? [])].map(deref);
  for (const p of all) {
    const { type } = typeOf(p.schema, pascal(op.operationId) + pascal(p.name));
    if (p.in === 'path') params.push({ src: `@Path("${p.name}") ${ident(camel(p.name))}: ${type}` });
    else if (p.in === 'query') params.push({ optional: !p.required, src: `@Query("${p.name}") ${ident(camel(p.name))}: ${type}${p.required ? '' : '? = null'}` });
  }
  const [bodyType, body] = Object.entries(op.requestBody?.content ?? {})[0] ?? [];
  const notes = [];
  if (bodyType === 'multipart/form-data') {
    notes.push('@Multipart');
    for (const [k, p] of Object.entries(deref(body.schema).properties)) params.push({ src: p.format === 'binary' ? `@Part ${camel(k)}: MultipartBody.Part` : `@Part("${k}") ${camel(k)}: RequestBody` });
  } else if (body) params.push({ src: `@Body body: ${typeOf(body.schema, `${pascal(op.operationId)}Body`).type}` });
  const ok = deref(Object.entries(op.responses).find(([s]) => s[0] === '2')?.[1]);
  const [resType, res] = Object.entries(ok?.content ?? {})[0] ?? [];
  let ret = '';
  if (resType === 'application/json') ret = `: ${typeOf(res.schema, `${pascal(op.operationId)}Response`).type}`;
  else if (resType) { ret = ': ResponseBody'; notes.push('@Streaming'); }
  const verb = method.toUpperCase(), rel = path.slice(1);
  const http = method === 'delete' && body ? `@HTTP(method = "DELETE", path = "${rel}", hasBody = true)` : `@${verb}("${rel}")`;
  params.sort((a, b) => Number(!!a.optional) - Number(!!b.optional));
  const roles = op['x-roles']?.length ? ` Roles: ${op['x-roles'].join(', ')}.` : '';
  const args = params.length > 1 ? `(\n${params.map((p) => `        ${p.src},`).join('\n')}\n    )` : `(${params.map((p) => p.src).join('')})`;
  const tag = pascal(op.tags[0]);
  if (!apis.has(tag)) apis.set(tag, []);
  apis.get(tag).push(`${kdoc(`${op.summary ?? op.operationId}.${roles}`, '    ')}${notes.map((n) => `    ${n}\n`).join('')}    ${http}\n    suspend fun ${op.operationId}${args}${ret}\n`);
}

const header = `// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.\n`;
const imports = (src, table) => Object.entries(table).filter(([n]) => new RegExp(`(?<![\\w.])${n}\\b`).test(src)).map(([, i]) => `import ${i}`).sort().join('\n');
const files = new Map();
const modelSrc = [...decls].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, s]) => s).join('\n');
files.set('Models.kt', `${header}@file:Suppress("unused")\n\npackage ${PKG}\n\n${imports(modelSrc, { Clearable: 'com.school.sms.core.network.Clearable', SerialName: 'kotlinx.serialization.SerialName', Serializable: 'kotlinx.serialization.Serializable', JsonObject: 'kotlinx.serialization.json.JsonObject' })}\n\n${modelSrc}`);
const HTTP = Object.fromEntries(['Body', 'DELETE', 'GET', 'HTTP', 'Multipart', 'PATCH', 'POST', 'PUT', 'Part', 'Path', 'Query', 'Streaming'].map((n) => [`@${n}`, `retrofit2.http.${n}`]));
for (const [tag, fns] of [...apis].sort(([a], [b]) => (a < b ? -1 : 1))) {
  const src = `interface ${tag}Api {\n${fns.join('\n')}}\n`;
  files.set(`${tag}Api.kt`, `${header}package ${PKG}\n\n${imports(src, { ...HTTP, MultipartBody: 'okhttp3.MultipartBody', RequestBody: 'okhttp3.RequestBody', ResponseBody: 'okhttp3.ResponseBody', JsonObject: 'kotlinx.serialization.json.JsonObject' })}\n\n${src}`);
}
const provided = [...apis.keys()].sort();
files.set('ApiModule.kt', `${header}package ${PKG}

import com.school.sms.core.network.api
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
internal object ApiModule {
${provided.map((t) => `    @Provides @Singleton fun ${camel(t)}Api(retrofit: Retrofit): ${t}Api = retrofit.api()`).join('\n')}
}
`);

const existing = existsSync(out) ? readdirSync(out) : [];
if (process.argv.includes('--check')) {
  const stale = [...new Set([...existing, ...files.keys()])].filter((f) => !files.has(f) || !existing.includes(f) || readFileSync(join(out, f), 'utf8') !== files.get(f));
  if (stale.length) { console.error(`Out of date: ${stale.join(', ')}. Run "npm run android:client" in backend/.`); process.exit(1); }
  console.log(`${files.size} generated files are up to date.`);
} else {
  mkdirSync(out, { recursive: true });
  existing.filter((f) => !files.has(f)).forEach((f) => rmSync(join(out, f)));
  for (const [f, src] of files) writeFileSync(join(out, f), src);
  console.log(`Wrote ${files.size} files: ${decls.size} models, ${operations.length} calls.`);
}
