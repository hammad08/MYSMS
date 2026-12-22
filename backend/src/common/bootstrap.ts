import { INestApplication } from '@nestjs/common';
import helmet from 'helmet';
import { AppConfig } from './config/config';
import { APP_CONFIG } from './config/config.module';
import { logLevelsFor, RedactingLogger } from './logging';
import { RequestContextMiddleware } from '../tenancy/request-context.middleware';

/**
 * HTTP-level setup shared by main.ts and the tests. Everything that must not be forgotten (validation, error envelope,
 * throttling, auth guards, request context) is registered in AppModule instead, so it cannot be skipped by a new entry point.
 * Create the app with { rawBody: true } (the WhatsApp webhook verifies a signature over the raw bytes).
 */
export function configureApp(app: INestApplication, cfg: AppConfig = app.get(APP_CONFIG)): void {
  const http = app.getHttpAdapter().getInstance();
  http.set('trust proxy', cfg.trustProxy);
  http.disable('x-powered-by');
  app.setGlobalPrefix('api/v1', { exclude: ['health'] });
  // Request id + AsyncLocalStorage context + access log. Registered at the Express level (not as Nest middleware) so it also
  // covers /health, which is outside the /api/v1 prefix. Without it TenantTx has no identity and fails closed.
  const requestContext = app.get(RequestContextMiddleware);
  app.use((req: unknown, res: unknown, next: () => void) => requestContext.use(req, res, next));
  app.use(helmet({
    // JSON API: nothing to render, so the strictest CSP and no framing.
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    hsts: { maxAge: 63072000, includeSubDomains: true },
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginResourcePolicy: { policy: 'same-site' },
  }));
  const allowed = new Set(cfg.corsOrigins);
  app.enableCors({
    // No Origin header (the Android app, curl, server calls) is not a browser cross-origin request and needs no CORS headers.
    origin: (origin, cb) => cb(null, !origin ? false : allowed.has(origin)),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
    credentials: false,
    maxAge: 600,
  });
  app.useLogger(new RedactingLogger('SMS', { logLevels: logLevelsFor(cfg.logLevel) }));
  app.enableShutdownHooks();
}
