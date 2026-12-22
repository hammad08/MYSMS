import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './common/bootstrap';
import { APP_CONFIG } from './common/config/config.module';
import { AppConfig } from './common/config/config';
import { logLevelsFor, RedactingLogger } from './common/logging';

async function bootstrap() {
  // Until the config is validated we do not know the log level; a config error prints names of variables only.
  const app = await NestFactory.create(AppModule, { rawBody: true, bufferLogs: true, logger: new RedactingLogger('SMS', { logLevels: logLevelsFor('log') }) });
  const cfg = app.get<AppConfig>(APP_CONFIG);
  configureApp(app, cfg);
  await app.listen(cfg.port, '0.0.0.0');
  new Logger('bootstrap').log(`API listening on :${cfg.port} (${cfg.nodeEnv})`);

  // Graceful shutdown: Nest closes the HTTP server and providers on SIGTERM/SIGINT (enableShutdownHooks); /health reports 503
  // from then on. A stuck connection cannot keep the process alive beyond the grace period.
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    process.once(sig, () => setTimeout(() => process.exit(1), cfg.shutdownGraceMs).unref());
  }
}
bootstrap().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(`Failed to start: ${e instanceof Error ? e.message : 'unknown error'}`);
  process.exit(1);
});
