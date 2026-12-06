import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotesController } from './controllers/notes.controller';
import { NoteBlocksController } from './controllers/note-blocks.controller';
import { SpecializedDocumentsController } from './controllers/specialized-documents.controller';
import { NotesService } from './services/notes.service';
import { NoteBlocksService } from './services/note-blocks.service';
import { SpecializedDocumentsService } from './services/specialized-documents.service';
import { NoteVersionsService } from './services/note-versions.service';
import { NoteLinksService } from './services/note-links.service';
import { NotesRepository } from './repositories/notes.repository';
import { DocumentStorageService } from './services/document-storage.service';
import { Note } from './entities/note.entity';
import { NoteVersion } from './entities/note-version.entity';
import { NoteLink } from './entities/note-link.entity';
import { SpacesModule } from '../spaces/spaces.module';

/**
 * Módulo de Notas y Documentos de Weave.
 * Arquitectura modular de Alta Cohesión:
 * - NotesController: Ciclo de vida general de notas, búsqueda, versiones, papelera, enlaces y respaldo.
 * - NoteBlocksController: Sub-recursos de bloques para documentos interactivos.
 * - SpecializedDocumentsController: Carga útil y persistencia directa de documentos puros.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Note, NoteVersion, NoteLink]),
    SpacesModule,
  ],
  controllers: [
    NotesController,
    NoteBlocksController,
    SpecializedDocumentsController,
  ],
  providers: [
    NotesService,
    NoteBlocksService,
    SpecializedDocumentsService,
    NoteVersionsService,
    NoteLinksService,
    NotesRepository,
    DocumentStorageService,
  ],
  exports: [
    NotesService,
    NoteBlocksService,
    SpecializedDocumentsService,
    NoteVersionsService,
    NoteLinksService,
    NotesRepository,
  ],
})
export class NotesModule {}
