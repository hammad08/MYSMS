import { Global, Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { JwtVerifier } from './jwt-verifier.service';
import { RolesGuard } from './roles.guard';
import { SUPABASE_ADMIN_CLIENT, SUPABASE_AUTH_CLIENT } from './supabase/auth-client';
import { HttpSupabaseAdminClient, HttpSupabaseAuthClient } from './supabase/http-clients';

@Global()
@Module({
  controllers: [AuthController],
  providers: [
    JwtVerifier, AuthGuard, RolesGuard, AuthService,
    { provide: SUPABASE_AUTH_CLIENT, useClass: HttpSupabaseAuthClient },
    { provide: SUPABASE_ADMIN_CLIENT, useClass: HttpSupabaseAdminClient },
  ],
  exports: [AuthGuard, RolesGuard, JwtVerifier, SUPABASE_ADMIN_CLIENT],
})
export class AuthModule {}
