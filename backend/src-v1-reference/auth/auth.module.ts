import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService, REFRESH_SECRET } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { RolesGuard } from './roles.guard';
import { TeacherScopeGuard } from './teacher-scope.guard';
import { TeacherScopeService } from './teacher-scope.service';
import { LoginThrottleService } from './login-throttle.service';
import { PrismaModule } from './prisma.service';

@Global()
@Module({
  imports: [
    PrismaModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (c: ConfigService) => ({ secret: c.getOrThrow<string>('JWT_ACCESS_SECRET'), signOptions: { algorithm: 'HS256' }, verifyOptions: { algorithms: ['HS256'] } }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    TeacherScopeService,
    { provide: LoginThrottleService, useFactory: () => new LoginThrottleService() },
    { provide: REFRESH_SECRET, inject: [ConfigService], useFactory: (c: ConfigService) => c.getOrThrow<string>('JWT_REFRESH_SECRET') },
    // Order matters: authenticate, then role check, then assignment scope.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: TeacherScopeGuard },
  ],
  exports: [AuthService, TeacherScopeService],
})
export class AuthModule {}
