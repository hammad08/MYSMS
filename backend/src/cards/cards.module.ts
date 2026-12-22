import { Module } from '@nestjs/common';
import { QrModule } from '../qr/qr.module';
import { CardsController } from './cards.controller';

@Module({ imports: [QrModule], controllers: [CardsController] })
export class CardsModule {}
