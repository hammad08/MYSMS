// Worker entrypoint: runs the WhatsApp outbox BullMQ processor without the HTTP server.
import 'reflect-metadata';
import { Logger, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { validateEnv } from './common/config';
import { PrismaModule } from './auth/prisma.service';
import { AuditModule } from './audit/audit.module';
import { OutboxWorkerModule } from './whatsapp/outbox/outbox.module';
import { OutboxService } from './whatsapp/outbox/outbox.service';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }), PrismaModule, AuditModule, OutboxWorkerModule],
})
export class WorkerModule {}

async function main() {
  const logger = new Logger('Worker');
  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: false });
  app.enableShutdownHooks();
  try {
    const n = await app.get(OutboxService).requeuePending();
    if (n) logger.log(`re-queued ${n} pending message(s)`);
  } catch (e) {
    logger.error(`startup sweep failed: ${(e as Error).message}`);
  }
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error('worker failed to start:', e instanceof Error ? e.message : e);
  process.exit(1);
});
