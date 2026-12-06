import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class LatexProjectFileDto {
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9_./-]*$/)
  path: string;

  @IsIn(['utf8', 'base64'])
  encoding: 'utf8' | 'base64';

  @IsString()
  @MaxLength(6_000_000)
  content: string;
}

export class CompileLatexDto {
  @IsString()
  @MinLength(1)
  @MaxLength(300_000)
  source: string;

  @IsOptional()
  @IsIn(['document', 'fragment'])
  mode?: 'document' | 'fragment';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(32)
  @ValidateNested({ each: true })
  @Type(() => LatexProjectFileDto)
  files?: LatexProjectFileDto[];

  @IsOptional()
  @IsBoolean()
  enableSyncTex?: boolean;
}
