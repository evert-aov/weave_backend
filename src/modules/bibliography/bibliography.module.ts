import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BibliographyEntry } from './entities/bibliography-entry.entity';
import { BibliographyService } from './bibliography.service';
import { BibliographyController } from './bibliography.controller';

@Module({
  imports: [TypeOrmModule.forFeature([BibliographyEntry])],
  controllers: [BibliographyController],
  providers: [BibliographyService],
  exports: [BibliographyService],
})
export class BibliographyModule {}
