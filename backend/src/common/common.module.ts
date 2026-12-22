import { Global, Module } from '@nestjs/common';
import { FieldEncryptionService } from './crypto/field-encryption.service';
import { HashService } from './crypto/hash.service';
import { HealthController } from './health/health.controller';

@Global()
@Module({
  controllers: [HealthController],
  providers: [FieldEncryptionService, HashService],
  exports: [FieldEncryptionService, HashService],
})
export class CommonModule {}
