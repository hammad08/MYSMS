import { Module } from '@nestjs/common';
import { ExamsModule } from '../exams/exams.module';
import { GradingModule } from '../grading/grading.module';
import { ResultsController } from './results.controller';
import { ResultsService } from './results.service';

@Module({ imports: [ExamsModule, GradingModule], controllers: [ResultsController], providers: [ResultsService], exports: [ResultsService] })
export class ResultsModule {}
