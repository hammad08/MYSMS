import { Module } from '@nestjs/common';
import { GradingModule } from '../grading/grading.module';
import { ExamsController } from './exams.controller';
import { ExamsService } from './exams.service';
import { PublicationService } from './publication.service';

@Module({ imports: [GradingModule], controllers: [ExamsController], providers: [ExamsService, PublicationService], exports: [ExamsService, PublicationService] })
export class ExamsModule {}
