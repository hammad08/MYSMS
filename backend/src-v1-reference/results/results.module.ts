import { Module } from '@nestjs/common';
import { GradingModule } from '../grading/grading.module';
import { ResultsController } from './results.controller';
import { ResultsService } from './results.service';

@Module({ imports: [GradingModule], controllers: [ResultsController], providers: [ResultsService], exports: [ResultsService] })
export class ResultsModule {}
