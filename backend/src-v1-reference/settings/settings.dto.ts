import { IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

export const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;
const MSG = 'must be a time in HH:mm (24h) format';

export class SettingsQuery {
  @IsOptional() @IsUUID() session?: string;
}

export class AttendanceSettingsDto {
  @IsOptional() @IsUUID() session_id?: string;
  @IsOptional() @Matches(HH_MM, { message: `school_start_time ${MSG}` }) school_start_time?: string;
  @Matches(HH_MM, { message: `late_after_time ${MSG}` }) late_after_time!: string;
  @IsString() @MaxLength(64) timezone!: string;
}
