import { randomBytes } from 'crypto';
import * as QRCode from 'qrcode';
import { hashQrValue } from '../attendance/attendance.service';

export const QR_PREFIX = 'SMS1.';

/** Same function attendance uses to look a scanned string up: SHA-256 hex of the FULL `SMS1.<token>` text. */
export const hashQrText = hashQrValue;

/** 128-bit random token, base64url (22 chars), wrapped as the QR text the scanner reads. */
export function newQrText(): string {
  return `${QR_PREFIX}${randomBytes(16).toString('base64url')}`;
}

export interface QrMatrix { size: number; get(x: number, y: number): boolean }

/** Error correction M (never lower). Quiet zone is added by the renderer. */
export function qrMatrix(text: string): QrMatrix {
  const q = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const { size, data } = q.modules;
  return { size, get: (x, y) => !!data[y * size + x] };
}
