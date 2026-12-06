import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { BibliographyService } from './bibliography.service';
import {
  CreateBibliographyDto,
  ImportBibliographyDto,
  LookupDoiDto,
  LookupIsbnDto,
  UpdateBibliographyDto,
} from './dto/bibliography.dto';

@ApiTags('Bibliography')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('api/bibliography')
export class BibliographyController {
  constructor(private readonly bibliography: BibliographyService) {}

  @Get()
  findAll(@CurrentUser('id') userId: string, @Query('q') q?: string) {
    return this.bibliography.findAll(userId, q);
  }

  @Get('export/bibtex')
  exportBibtex(@CurrentUser('id') userId: string, @Query('ids') ids?: string) {
    const idList = ids
      ? ids.split(',').map((s) => s.trim()).filter(Boolean)
      : undefined;
    return this.bibliography.exportBibtex(userId, idList);
  }

  @Post('lookup/doi')
  lookupDoi(@Body() dto: LookupDoiDto) {
    return this.bibliography.lookupDoi(dto.doi);
  }

  @Post('lookup/isbn')
  lookupIsbn(@Body() dto: LookupIsbnDto) {
    return this.bibliography.lookupIsbn(dto.isbn);
  }

  @Post('import')
  importEntries(
    @CurrentUser('id') userId: string,
    @Body() dto: ImportBibliographyDto,
  ) {
    return this.bibliography.importEntries(userId, dto);
  }

  @Post()
  create(@CurrentUser('id') userId: string, @Body() dto: CreateBibliographyDto) {
    return this.bibliography.create(userId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateBibliographyDto,
  ) {
    return this.bibliography.update(userId, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.bibliography.remove(userId, id);
  }
}
