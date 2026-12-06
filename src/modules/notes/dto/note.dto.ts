import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { CreateBlockDto } from './block.dto';
import type { NoteStatus } from '../entities/note.entity';

/**
 * DTO para la creación de un nuevo documento / nota.
 */
export class CreateNoteDto {
  @IsString()
  @IsNotEmpty()
  title: string;

  @IsString()
  @IsOptional()
  lead?: string;

  @IsString()
  @IsOptional()
  space?: string;

  @IsString()
  @IsOptional()
  docType?: string;

  @IsString()
  @IsOptional()
  docUrl?: string;

  @IsOptional()
  docData?: any;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  tags?: string[];

  @IsBoolean()
  @IsOptional()
  isFavorite?: boolean;

  @IsIn(['draft', 'review', 'final'])
  @IsOptional()
  status?: NoteStatus;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateBlockDto)
  @IsOptional()
  blocks?: CreateBlockDto[];
}

/**
 * DTO para la actualización de un documento / nota existente.
 */
export class UpdateNoteDto {
  @IsString()
  @IsOptional()
  title?: string;

  @IsString()
  @IsOptional()
  lead?: string;

  @IsString()
  @IsOptional()
  space?: string;

  @IsString()
  @IsOptional()
  docType?: string;

  @IsString()
  @IsOptional()
  docUrl?: string;

  @IsOptional()
  docData?: any;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  tags?: string[];

  @IsBoolean()
  @IsOptional()
  isFavorite?: boolean;

  @IsIn(['draft', 'review', 'final'])
  @IsOptional()
  status?: NoteStatus;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateBlockDto)
  @IsOptional()
  blocks?: CreateBlockDto[];
}

export class SearchNotesQueryDto {
  @IsString()
  @IsOptional()
  @MaxLength(300)
  q?: string;

  @IsString()
  @IsOptional()
  space?: string;

  @IsString()
  @IsOptional()
  tag?: string;

  @IsIn(['draft', 'review', 'final'])
  @IsOptional()
  status?: NoteStatus;

  @IsString()
  @IsOptional()
  docType?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  favorite?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class CreateNoteVersionDto {
  @IsString()
  @IsOptional()
  @MaxLength(160)
  label?: string;
}

export class BackupSpaceDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsOptional()
  path?: string;

  @IsString()
  @IsOptional()
  color?: string;

  @IsString()
  @IsOptional()
  icon?: string;
}

export class BackupNoteDto {
  @IsString()
  @IsNotEmpty()
  title: string;

  @IsString()
  @IsOptional()
  lead?: string;

  @IsString()
  @IsOptional()
  space?: string;

  @IsString()
  @IsOptional()
  docType?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  tags?: string[];

  @IsBoolean()
  @IsOptional()
  isFavorite?: boolean;

  @IsIn(['draft', 'review', 'final'])
  @IsOptional()
  status?: NoteStatus;

  @IsArray()
  @IsOptional()
  blocks?: any[];

  @IsOptional()
  docData?: any;
}

export class ImportBackupDto {
  @IsInt()
  @IsOptional()
  version?: number;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BackupSpaceDto)
  @IsOptional()
  spaces?: BackupSpaceDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BackupNoteDto)
  notes: BackupNoteDto[];

  @IsObject()
  @IsOptional()
  metadata?: Record<string, any>;
}
