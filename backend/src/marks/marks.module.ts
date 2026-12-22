import { Module } from '@nestjs/common';
import { ExamsModule } from '../exams/exams.module';
import { MarksController } from './marks.controller';
import { MarksService } from './marks.service';

@Module({ imports: [ExamsModule], controllers: [MarksController], providers: [MarksService], exports: [MarksService] })
export class MarksModule {}
