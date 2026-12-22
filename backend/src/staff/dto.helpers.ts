import { ParseUUIDPipe } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { applyDecorators } from '@nestjs/common';
import { Matches } from 'class-validator';
import { normalizePhone } from './phone';

/** Path id pipe that answers with the contract's 422 validation envelope instead of 400. */
export const uuidParam = () => new ParseUUIDPipe({ errorHttpStatusCode: 422 });

/** Pakistani mobile accepted as 03001234567, +92 300 1234567 or +923001234567; stored as +923001234567. */
export const IsPkMobile = () => applyDecorators(
  Transform(({ value }) => (typeof value === 'string' ? normalizePhone(value) ?? value : value)),
  Matches(/^\+923\d{9}$/, { message: 'phone must be a Pakistani mobile number such as +923001234567' }),
);

export const trimmed = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
export const lowered = () => Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value));
