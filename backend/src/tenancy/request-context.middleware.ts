import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { RequestContext } from './request-context';

const SAFE_ID = /^[A-Za-z0-9-]{8,64}$/;

/**
 * Registered by configureApp(). First thing on every request: request id (reuses a well-formed X-Request-Id from the proxy), AsyncLocalStorage context,
 * no-store caching (responses hold private data), access log without query string or body, and the /api/v1/health alias.
 */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  private readonly log = new Logger('http');
  constructor(private readonly ctx: RequestContext) {}

  use(req: any, res: any, next: () => void) {
    const incoming = req.headers['x-request-id'];
    const id = typeof incoming === 'string' && SAFE_ID.test(incoming) ? incoming : randomUUID();
    req.requestId = id;
    res.setHeader('X-Request-Id', id);
    res.setHeader('Cache-Control', 'no-store');
    if (/^\/api\/v1\/health\/?(\?|$)/i.test(req.url)) req.url = req.url.replace(/^\/api\/v1/i, '');
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number((process.hrtime.bigint() - started) / 1_000_000n);
      this.log.log(`${req.method} ${String(req.originalUrl).split('?')[0]} ${res.statusCode} ${ms}ms request_id=${id}${req.auth ? ` user=${req.auth.userId}${req.auth.schoolId ? ` school=${req.auth.schoolId}` : ''}` : ''}`);
    });
    this.ctx.run(id, () => next());
  }
}
