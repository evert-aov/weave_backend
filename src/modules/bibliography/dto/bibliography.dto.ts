import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export const BIB_ENTRY_TYPES = [
  'article',
  'book',
  'inproceedings',
  'incollection',
  'phdthesis',
  'mastersthesis',
  'techreport',
  'misc',
] as const;

export class CreateBibliographyDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  citationKey?: string;

  @IsOptional()
  @IsString()
  @IsIn(BIB_ENTRY_TYPES)
  entryType?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(600)
  title: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  authors?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(16)
  year?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  journal?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  publisher?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  volume?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  issue?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  pages?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  doi?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  isbn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  url?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  abstract?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  tags?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  notes?: string;
}

export class UpdateBibliographyDto {
  @IsOptional() @IsString() @MaxLength(120) citationKey?: string;
  @IsOptional() @IsString() @IsIn(BIB_ENTRY_TYPES) entryType?: string;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(600) title?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) authors?: string[];
  @IsOptional() @IsString() @MaxLength(16) year?: string;
  @IsOptional() @IsString() @MaxLength(300) journal?: string;
  @IsOptional() @IsString() @MaxLength(300) publisher?: string;
  @IsOptional() @IsString() @MaxLength(64) volume?: string;
  @IsOptional() @IsString() @MaxLength(64) issue?: string;
  @IsOptional() @IsString() @MaxLength(64) pages?: string;
  @IsOptional() @IsString() @MaxLength(255) doi?: string;
  @IsOptional() @IsString() @MaxLength(64) isbn?: string;
  @IsOptional() @IsString() @MaxLength(1000) url?: string;
  @IsOptional() @IsString() @MaxLength(10_000) abstract?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) tags?: string[];
  @IsOptional() @IsString() @MaxLength(10_000) notes?: string;
}

export class LookupDoiDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  doi: string;
}

export class LookupIsbnDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  isbn: string;
}

export class ImportBibliographyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500_000)
  content: string;

  @IsIn(['bibtex', 'ris'])
  format: 'bibtex' | 'ris';
}
