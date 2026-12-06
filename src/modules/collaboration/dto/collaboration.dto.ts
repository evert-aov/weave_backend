import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateNoteShareDto {
  @IsIn(['read', 'comment'])
  permission: 'read' | 'comment';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  expiresInDays?: number;
}

export class CreateCommentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  content: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  parentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  anchorId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(600)
  anchorQuote?: string;
}

export class CreateSharedCommentDto extends CreateCommentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  authorName: string;
}

export class UpdateCommentDto {
  @IsOptional()
  @IsBoolean()
  resolved?: boolean;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  content?: string;
}
