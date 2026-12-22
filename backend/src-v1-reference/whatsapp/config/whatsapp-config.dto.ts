import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';

export class WhatsappSettingsUpdateDto {
  @IsOptional() @IsString() @Matches(/^\d{5,30}$/, { message: 'phone_number_id must be digits' }) phone_number_id?: string;
  @IsOptional() @IsString() @Matches(/^\d{5,30}$/, { message: 'waba_id must be digits' }) waba_id?: string;
  @IsOptional() @IsString() @Length(8, 1024) access_token?: string;
  @IsOptional() @IsString() @Length(8, 512) webhook_secret?: string;
  @IsOptional() @IsString() @Length(8, 256) verify_token?: string;
}

export class TemplateListQuery {
  @IsOptional() @IsIn(['result', 'notice', 'diary']) purpose?: 'result' | 'notice' | 'diary';
}

export class SetTemplatePurposeDto {
  @IsIn(['result', 'notice', 'diary']) purpose!: 'result' | 'notice' | 'diary';
}
