import { Module } from '@nestjs/common';
import { AdmissionNumberService } from './admission-number.service';
import { AdmissionsController } from './admissions.controller';

@Module({
  controllers: [AdmissionsController],
  providers: [AdmissionNumberService],
  exports: [AdmissionNumberService],
})
export class AdmissionsModule {}
