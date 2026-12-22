import { Module } from '@nestjs/common';
import { AdmissionsModule } from '../admissions/admissions.module';
import { GuardiansService } from './guardians.service';
import { StudentAccessService } from './student-access.service';
import { StudentsController } from './students.controller';
import { StudentsService } from './students.service';

@Module({
  imports: [AdmissionsModule],
  controllers: [StudentsController],
  providers: [StudentsService, GuardiansService, StudentAccessService],
  exports: [StudentsService, GuardiansService, StudentAccessService],
})
export class StudentsModule {}
