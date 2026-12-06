import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { NotesService } from '../services/notes.service';
import { NotesRepository } from '../repositories/notes.repository';
import { SpecializedDocumentsService } from '../services/specialized-documents.service';
import { NoteVersionsService } from '../services/note-versions.service';
import { NoteLinksService } from '../services/note-links.service';
import {
  extractReferencedNoteIds,
  extractSearchableText,
} from '../services/note-text-extractor';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';

/**
 * Controlador de Documentos Especializados (Word, Excel, Slide, Canvas).
 * Expone endpoints REST dedicados bajo /api/notes/:id/document
 * para interactuar directamente con la carga útil del documento especializado.
 */
@ApiTags('Specialized Documents')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('api/notes/:id/document')
export class SpecializedDocumentsController {
  constructor(
    private readonly notesService: NotesService,
    private readonly notesRepository: NotesRepository,
    private readonly specializedDocumentsService: SpecializedDocumentsService,
    private readonly noteVersionsService: NoteVersionsService,
    private readonly noteLinksService: NoteLinksService,
  ) {}

  /**
   * Obtiene la carga útil física (docData) de un documento especializado.
   */
  @Get()
  async getDocument(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    const note = await this.notesRepository.findByIdAndUser(id, userId);
    if (!note) {
      throw new NotFoundException('Note not found');
    }

    if (!note.docType || note.docType === 'block') {
      return {
        noteId: id,
        docType: 'block',
        docUrl: note.docUrl,
        docData: { blocks: note.blocks },
      };
    }

    if (note.docType === 'latex')
      return {
        noteId: id,
        docType: note.docType,
        docUrl: note.docUrl,
        docData: note.docData,
      };

    const docData =
      await this.specializedDocumentsService.readSpecializedDocument(
        id,
        note.docType,
      );

    return {
      noteId: id,
      docType: note.docType,
      docUrl: note.docUrl,
      docData,
    };
  }

  /**
   * Actualiza el contenido especializado en disco y actualiza metadatos en PostgreSQL si aplica.
   */
  @Put()
  async updateDocument(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body('docData') docData: any,
  ) {
    const note = await this.notesRepository.findByIdAndUser(id, userId);
    if (!note) {
      throw new NotFoundException('Note not found');
    }

    const docType = note.docType || 'doc';
    if (docType === 'block' || docType === 'latex') {
      if (docType === 'block' && !Array.isArray(docData?.blocks))
        throw new BadRequestException('Se requiere una lista de bloques');
      const updated = await this.notesService.updateNote(
        id,
        userId,
        docType === 'block' ? { blocks: docData.blocks } : { docData },
      );
      return {
        noteId: id,
        docType,
        docUrl: updated.docUrl,
        docData:
          docType === 'block' ? { blocks: updated.blocks } : updated.docData,
      };
    }
    const { docUrl, memoryDocData } =
      await this.specializedDocumentsService.updateSpecializedDocument(
        id,
        docType,
        docData,
        note.title,
      );

    const searchText = extractSearchableText({ docType, docData: memoryDocData });
    await this.notesRepository.update(id, userId, {
      ...(docUrl && docUrl !== note.docUrl ? { docUrl } : {}),
      searchText,
    });
    await this.noteVersionsService.maybeCreateAutoSnapshot(id, userId);
    await this.noteLinksService.syncLinks(
      userId,
      id,
      extractReferencedNoteIds({ docData: memoryDocData }, id),
    );

    return {
      noteId: id,
      docType,
      docUrl: docUrl || note.docUrl,
      docData: memoryDocData,
    };
  }
}
