import { Controller, Get, Header, Param, StreamableFile } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { measuringFonts } from '../pdf/canvas';
import { QrService } from '../qr/qr.service';
import { uuidParam } from '../staff/dto.helpers';
import { layoutCards } from './card-sheet';

/** Printable cards for a whole section. Made on request and not stored. */
@Controller('sections')
export class CardsController {
  constructor(private readonly qr: QrService) {}

  @Roles('admin') @Get(':id/qr-cards.pdf') @Header('Cache-Control', 'no-store')
  async sheet(@Param('id', uuidParam()) id: string): Promise<StreamableFile> {
    const d = await this.qr.sectionCards(id);
    const data = await layoutCards(await measuringFonts(), d).save(`${d.className}-${d.sectionName}`);
    return new StreamableFile(data, { type: 'application/pdf', disposition: 'attachment; filename="student-cards.pdf"', length: data.length });
  }
}
