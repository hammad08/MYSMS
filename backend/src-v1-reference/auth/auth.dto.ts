import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  @IsString() @MinLength(1) @MaxLength(200) login!: string;
  @IsString() @MinLength(1) @MaxLength(200) password!: string;
  @IsOptional() @IsString() @MaxLength(100) device_name?: string;
}
export class RefreshDto {
  @IsString() @MinLength(10) @MaxLength(500) refresh_token!: string;
}
export class ChangePasswordDto {
  @IsString() current_password!: string;
  @IsString() @MinLength(8) @MaxLength(200) new_password!: string;
}
