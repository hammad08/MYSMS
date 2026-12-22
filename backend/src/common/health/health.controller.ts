import { Controller, Get, HttpCode, Inject, OnApplicationShutdown, Res } from '@nestjs/common';
import { AppConfig } from '../config/config';
import { APP_CONFIG } from '../config/config.module';
import { DbHealth } from '../../tenancy/prisma.service';
import { Public } from '../../auth/decorators';

@Controller()
export class HealthController implements OnApplicationShutdown {
  private closing = false;
  constructor(private readonly db: DbHealth, @Inject(APP_CONFIG) private readonly cfg: AppConfig) {}

  /** Public on purpose (load balancers and the compose healthcheck carry no token). Reveals only status, version and time. */
  @Public()
  @Get('health')
  @HttpCode(200)
  async health(@Res({ passthrough: true }) res: any) {
    const dbOk = !this.closing && (await this.db.check());
    if (!dbOk) res.status(503);
    return { status: dbOk ? 'ok' : 'degraded', version: this.cfg.version, time: new Date().toISOString() };
  }

  onApplicationShutdown() { this.closing = true; }
}
