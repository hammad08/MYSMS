import { Module } from '@nestjs/common';
import { StudentsController } from './students.controller';
import { StudentsService } from './students.service';
import { LocalDiskStorageService, STORAGE_SERVICE } from './storage.service';

@Module({
  controllers: [StudentsController],
  providers: [StudentsService, { provide: STORAGE_SERVICE, useClass: LocalDiskStorageService }],
  exports: [StudentsService],
})
export class StudentsModule {}
