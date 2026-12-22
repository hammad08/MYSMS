import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../auth/prisma.service';
import { CryptoService } from '../config/crypto.service';
import { signatureMatches, safeEqual } from './webhook.signature';

/** Reads the stored (encrypted) webhook secret and verify token. Never throws and never logs values. */
@Injectable()
export class WebhookAuthService {
  constructor(private readonly prisma: PrismaService, private readonly crypto: CryptoService) {}

  private async secrets(): Promise<{ secret: string | null; verifyToken: string | null }> {
    try {
      const row: any = await this.prisma.whatsappConfig.findFirst();
      const dec = (v?: string | null) => {
        if (!v) return null;
        try { return this.crypto.decrypt(v); } catch { return null; }
      };
      return { secret: dec(row?.webhook_secret_encrypted), verifyToken: dec(row?.verify_token) };
    } catch {
      return { secret: null, verifyToken: null };
    }
  }

  async verifySignature(raw: Buffer | undefined, header: string | undefined): Promise<boolean> {
    if (!raw || !header) return false;
    const { secret } = await this.secrets();
    if (!secret) return false;
    return signatureMatches(secret, raw, header);
  }

  async verifyToken(token: unknown): Promise<boolean> {
    if (typeof token !== 'string' || !token) return false;
    const { verifyToken } = await this.secrets();
    if (!verifyToken) return false;
    return safeEqual(verifyToken, token);
  }
}
