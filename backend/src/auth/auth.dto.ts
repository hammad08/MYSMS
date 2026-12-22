import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @MinLength(1) @MaxLength(256) password!: string;
  /** Accepted for contract compatibility; identity comes from Supabase, never from this hint. */
  @IsOptional() @IsString() @MaxLength(100) school_hint?: string;
}

export class RefreshDto {
  @IsString() @MinLength(10) @MaxLength(2048) refresh_token!: string;
}

export class LogoutDto {
  @IsOptional() @IsString() @MaxLength(2048) refresh_token?: string;
}
