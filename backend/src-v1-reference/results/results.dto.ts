import { IsOptional, IsUUID } from 'class-validator';

export class StudentResultQuery {
  @IsUUID() term!: string;
}

export class ClassResultQuery {
  @IsUUID() class!: string;
  @IsOptional() @IsUUID() section?: string;
  @IsUUID() term!: string;
}
