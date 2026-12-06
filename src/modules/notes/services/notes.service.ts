import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { newRecordId } from '../../../database/record';
import { NotesRepository, type NoteSearchParams } from '../repositories/notes.repository';
import { SpecializedDocumentsService } from './specialized-documents.service';
import { NoteBlocksService } from './note-blocks.service';
import { NoteVersionsService } from './note-versions.service';
import { NoteLinksService } from './note-links.service';
import { SpacesService } from '../../spaces/services/spaces.service';
import {
  extractReferencedNoteIds,
  extractSearchableText,
} from './note-text-extractor';
import {
  CreateNoteDto,
  ImportBackupDto,
  UpdateNoteDto,
} from '../dto/note.dto';
import { CreateBlockDto, UpdateBlockDto, ReorderBlocksDto } from '../dto/block.dto';
import { Block } from '../entities/block.entity';

/**
 * Servicio de dominio para Gestión de Notas.
 * Actúa como orquestador de alto nivel aplicando Alta Cohesión:
 * - Delega la gestión de bloques a NoteBlocksService.
 * - Delega la persistencia física de documentos especializados a SpecializedDocumentsService.
 * - Gestiona la identidad, pertenencia a espacios, búsqueda, versiones, papelera y respaldo.
 */
@Injectable()
export class NotesService {
  constructor(
    private readonly notesRepository: NotesRepository,
    private readonly specializedDocsService: SpecializedDocumentsService,
    private readonly noteBlocksService: NoteBlocksService,
    private readonly noteVersionsService: NoteVersionsService,
    private readonly noteLinksService: NoteLinksService,
    private readonly spacesService: SpacesService,
  ) {}

  /**
   * Obtiene la lista de notas de un usuario filtradas opcionalmente por espacio.
   * La vista resumida omite contenidos y lecturas de disco para la navegación inicial.
   */
  async getNotes(userId: string, space?: string, summaryOnly = false) {
    let notes = summaryOnly
      ? await this.notesRepository.findAllByUser(userId, space, true)
      : await this.notesRepository.findAllByUser(userId, space);
    if (notes.length === 0 && (!space || space === 'all' || space === 'Research')) {
      if (!(await this.notesRepository.hasNotes(userId))) {
        const welcomeNote = await this.notesRepository.create({
          userId,
          title: 'Bienvenido a Weave',
          lead: 'Tu espacio de trabajo privado para notas, código y fórmulas.',
          space: 'Research',
          tags: ['Inicio'],
          blocks: [
            {
              id: `b-${Date.now()}-1`,
              type: 'text',
              order: 0,
              content: {
                html: '<p>Este es tu espacio personal. Toda tu información y notas están aisladas de forma segura en tu cuenta.</p>',
              },
              metadata: {},
            },
          ],
        });
        notes = [welcomeNote];
      }
    }

    if (summaryOnly) {
      return notes.map(note => {
        const { blocks, docData, contentFile, ...summary } = note;
        return summary;
      });
    }

    return Promise.all(
      notes.map(async (n) => {
        const { contentFile, ...noteObj } = n;
        return this.specializedDocsService.hydrateDocument(noteObj);
      }),
    );
  }

  /**
   * Obtiene un documento de nota por su identificador.
   * Hidrata asíncronamente 'docData' a través del servicio especializado.
   */
  async getNoteById(id: string, userId: string) {
    const note = await this.notesRepository.findByIdAndUser(id, userId);
    if (!note) {
      throw new NotFoundException('Note not found');
    }

    const { contentFile, ...noteObj } = note;
    return this.specializedDocsService.hydrateDocument(noteObj);
  }

  /**
   * Crea una nueva nota. Si es especializada ('sheet', 'doc', 'canvas', 'slide'),
   * delega la escritura física en disco al servicio especializado.
   */
  async createNote(userId: string, createNoteDto: CreateNoteDto) {
    const docType = createNoteDto.docType || 'block';
    const noteId = newRecordId();

    let docUrl: string | null = null;
    let initialDocData: any = null;

    if (docType !== 'block' && docType !== 'latex') {
      const result = await this.specializedDocsService.createSpecializedDocument(
        noteId,
        docType,
        createNoteDto.title,
        createNoteDto.docData,
      );
      docUrl = result.docUrl;
      initialDocData = result.initialDocData;
    }

    const initialBlocks: Block[] = createNoteDto.blocks?.length
      ? (createNoteDto.blocks as Block[])
      : docType === 'block'
      ? [
          {
            id: `b-${Date.now()}-1`,
            type: 'text',
            order: 0,
            content: {
              html: '<p>Start writing your thoughts, formulas, or code here...</p>',
            },
            metadata: {},
          },
        ]
      : [];

    const resolvedDocData =
      docType === 'latex' ? this.latexData(createNoteDto.docData) : initialDocData;
    const searchText = extractSearchableText({
      docType,
      blocks: initialBlocks,
      docData: resolvedDocData,
    });

    const created = await this.notesRepository.create({
      _id: noteId,
      userId,
      title: createNoteDto.title,
      lead: createNoteDto.lead ?? '',
      space: createNoteDto.space ?? 'Research',
      docType: docType,
      docUrl: docUrl || undefined,
      docData: docType === 'latex' ? resolvedDocData : null,
      tags: createNoteDto.tags ?? [],
      isFavorite: createNoteDto.isFavorite ?? false,
      status: createNoteDto.status ?? 'draft',
      searchText,
      blocks: initialBlocks,
    });

    const { contentFile, ...createdObj } = created;
    if (docType !== 'block' && docType !== 'latex') {
      createdObj.docData = initialDocData;
    }
    const targetIds = extractReferencedNoteIds(
      { blocks: initialBlocks, docData: resolvedDocData },
      created._id,
    );
    if (targetIds.length > 0) {
      await this.noteLinksService.syncLinks(userId, created._id, targetIds);
    }
    return createdObj;
  }

  /**
   * Actualiza el contenido y metadatos de un documento.
   * Persiste de forma asíncrona datos especializados a través de SpecializedDocumentsService.
   */
  async updateNote(id: string, userId: string, updateNoteDto: UpdateNoteDto) {
    const note = await this.notesRepository.findByIdAndUser(id, userId);
    if (!note) {
      throw new NotFoundException('Note not found');
    }

    const effectiveDocType = updateNoteDto.docType || note.docType || 'block';
    let memoryDocData: any = undefined;
    if (effectiveDocType === 'latex' && updateNoteDto.docData !== undefined) {
      updateNoteDto.docData = this.latexData(updateNoteDto.docData);
    }

    if (effectiveDocType !== 'block' && effectiveDocType !== 'latex') {
      if (updateNoteDto.docData !== undefined && updateNoteDto.docData !== null) {
        const result = await this.specializedDocsService.updateSpecializedDocument(
          id,
          effectiveDocType,
          updateNoteDto.docData,
          updateNoteDto.title,
        );
        if (result.docUrl) {
          updateNoteDto.docUrl = result.docUrl;
        }
        memoryDocData = result.memoryDocData;
        updateNoteDto.docData = null;
      } else if (updateNoteDto.title && effectiveDocType !== 'slide') {
        const existingData = await this.specializedDocsService.readSpecializedDocument(id, effectiveDocType);
        if (existingData && typeof existingData === 'object') {
          existingData.title = updateNoteDto.title;
          await this.specializedDocsService.updateSpecializedDocument(id, effectiveDocType, existingData);
        }
      }
    }

    let searchText: string | undefined;
    const contentChanged =
      updateNoteDto.blocks !== undefined ||
      updateNoteDto.docData !== undefined ||
      memoryDocData !== undefined;

    if (
      contentChanged ||
      updateNoteDto.title !== undefined ||
      updateNoteDto.lead !== undefined
    ) {
      let docDataForIndex =
        memoryDocData !== undefined
          ? memoryDocData
          : updateNoteDto.docData !== undefined
          ? updateNoteDto.docData
          : note.docData;
      if (
        docDataForIndex == null &&
        effectiveDocType !== 'block' &&
        effectiveDocType !== 'latex'
      ) {
        docDataForIndex = await this.specializedDocsService.readSpecializedDocument(
          id,
          effectiveDocType,
        );
      }
      searchText = extractSearchableText({
        docType: effectiveDocType,
        blocks: (updateNoteDto.blocks as Block[] | undefined) ?? note.blocks,
        docData: docDataForIndex,
      });
    }

    const updated = await this.notesRepository.update(id, userId, {
      ...updateNoteDto,
      ...(searchText !== undefined ? { searchText } : {}),
      blocks: updateNoteDto.blocks as Block[] | undefined,
    });

    if (!updated) {
      throw new NotFoundException('Note update failed');
    }

    if (contentChanged) {
      await this.noteVersionsService.maybeCreateAutoSnapshot(id, userId);
      const targetIds = extractReferencedNoteIds(
        {
          blocks: (updateNoteDto.blocks as Block[] | undefined) ?? note.blocks,
          docData:
            memoryDocData !== undefined
              ? memoryDocData
              : updateNoteDto.docData !== undefined
              ? updateNoteDto.docData
              : note.docData,
        },
        id,
      );
      await this.noteLinksService.syncLinks(userId, id, targetIds);
    }

    const { contentFile, ...resultObj } = updated;
    if (effectiveDocType !== 'block' && effectiveDocType !== 'latex') {
      if (memoryDocData !== undefined) {
        resultObj.docData = memoryDocData;
      } else {
        resultObj.docData = await this.specializedDocsService.readSpecializedDocument(id, effectiveDocType);
      }
    }
    return resultObj;
  }

  /**
   * Envía un documento a la papelera (soft delete) conservando sus archivos y snapshots.
   */
  async deleteNote(id: string, userId: string) {
    const note = await this.notesRepository.findByIdAndUser(id, userId);
    if (!note) {
      throw new NotFoundException('Note not found');
    }

    const moved = await this.notesRepository.softDelete(id, userId);
    if (!moved) {
      throw new NotFoundException('Note not found');
    }
    return { success: true, message: 'Note moved to trash' };
  }

  async getTrash(userId: string) {
    const rows = await this.notesRepository.findTrashByUser(userId);
    return rows.map(({ contentFile, blocks, docData, searchText, ...summary }) => summary);
  }

  async restoreNote(id: string, userId: string) {
    const restored = await this.notesRepository.restoreFromTrash(id, userId);
    if (!restored) {
      throw new NotFoundException('Trashed note not found');
    }
    return this.getNoteById(id, userId);
  }

  async permanentlyDeleteNote(id: string, userId: string) {
    const note = await this.notesRepository.findByIdAndUserIncludingDeleted(id, userId);
    if (!note) {
      throw new NotFoundException('Note not found');
    }
    await this.noteVersionsService.cleanupNoteVersions(id, userId);
    const deleted = await this.notesRepository.hardDelete(id, userId);
    if (!deleted) {
      throw new NotFoundException('Note not found');
    }
    if (note.docType && note.docType !== 'block' && note.docType !== 'latex') {
      await this.specializedDocsService.deleteSpecializedDocument(id, note.docType);
    }
    return { success: true, message: 'Note permanently deleted' };
  }

  async emptyTrash(userId: string) {
    const trashed = await this.notesRepository.findTrashByUser(userId);
    let deletedCount = 0;
    for (const item of trashed) {
      await this.noteVersionsService.cleanupNoteVersions(item._id, userId);
      const removed = await this.notesRepository.hardDelete(item._id, userId);
      if (removed) {
        deletedCount++;
        if (item.docType && item.docType !== 'block' && item.docType !== 'latex') {
          await this.specializedDocsService.deleteSpecializedDocument(item._id, item.docType);
        }
      }
    }
    return { success: true, deletedCount };
  }

  async searchNotes(userId: string, query: NoteSearchParams) {
    return this.notesRepository.searchByUser(userId, query);
  }

  async getBacklinks(userId: string, noteId: string) {
    const note = await this.notesRepository.findByIdAndUser(noteId, userId);
    if (!note) throw new NotFoundException('Note not found');
    return this.noteLinksService.getBacklinks(userId, noteId);
  }

  async getKnowledgeGraph(userId: string, space?: string) {
    return this.noteLinksService.getGraph(userId, space);
  }

  async exportWorkspaceBackup(userId: string, space?: string) {
    const allSpaces = await this.spacesService.getSpaces(userId);
    const filteredSpaces =
      space && space !== 'all'
        ? allSpaces.filter(
            (s) =>
              (s.path || s.name).toLowerCase() === space.toLowerCase() ||
              (s.path || s.name).toLowerCase().startsWith(`${space.toLowerCase()}/`),
          )
        : allSpaces;

    const rawNotes = await this.notesRepository.findAllByUser(userId, space);
    const notes = await Promise.all(
      rawNotes.map(async (note) => {
        const hydrated = await this.specializedDocsService.hydrateDocument({ ...note });
        return {
          title: hydrated.title,
          lead: hydrated.lead,
          space: hydrated.space,
          docType: hydrated.docType || 'block',
          tags: hydrated.tags || [],
          isFavorite: Boolean(hydrated.isFavorite),
          status: hydrated.status || 'draft',
          blocks: hydrated.blocks || [],
          docData: hydrated.docData ?? null,
          createdAt: hydrated.createdAt,
          updatedAt: hydrated.updatedAt,
        };
      }),
    );

    return {
      format: 'weave-workspace-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      spaces: filteredSpaces.map((s) => ({
        name: s.name,
        path: s.path || s.name,
        color: s.color || 'indigo',
        icon: s.icon || 'folder',
      })),
      notes,
    };
  }

  async importWorkspaceBackup(userId: string, payload: ImportBackupDto) {
    if (!Array.isArray(payload?.notes)) {
      throw new BadRequestException('El respaldo debe contener una lista de notas.');
    }
    if (payload.notes.length > 500) {
      throw new BadRequestException('El respaldo supera el límite de 500 notas por importación.');
    }

    const existingSpaces = await this.spacesService.getSpaces(userId);
    const spaceByPath = new Map<string, string>();
    for (const s of existingSpaces) {
      const p = (s.path || s.name).toLowerCase();
      spaceByPath.set(p, s._id);
    }

    let importedSpaces = 0;
    const requestedPaths = new Set<string>();
    for (const sp of payload.spaces ?? []) {
      const p = (sp.path || sp.name || '').trim();
      if (p) requestedPaths.add(p);
    }
    for (const n of payload.notes) {
      const p = (n.space || '').trim();
      if (p) requestedPaths.add(p);
    }

    const sortedPaths = Array.from(requestedPaths).sort(
      (a, b) => a.split('/').length - b.split('/').length,
    );

    for (const fullPath of sortedPaths) {
      const segments = fullPath
        .split('/')
        .map((seg) => seg.trim())
        .filter(Boolean);
      let currentPath = '';
      let parentId: string | null = null;
      for (const segment of segments) {
        currentPath = currentPath ? `${currentPath}/${segment}` : segment;
        const key = currentPath.toLowerCase();
        if (spaceByPath.has(key)) {
          parentId = spaceByPath.get(key)!;
          continue;
        }
        const meta = (payload.spaces ?? []).find(
          (s) => (s.path || s.name).toLowerCase() === key,
        );
        const created = await this.spacesService.createSpace(userId, {
          name: segment,
          parentId,
          color: meta?.color || 'indigo',
          icon: meta?.icon || 'folder',
        });
        spaceByPath.set(key, created._id);
        parentId = created._id;
        importedSpaces++;
      }
    }

    const importedNotes = [];
    for (const item of payload.notes) {
      const created = await this.createNote(userId, {
        title: item.title || 'Untitled note',
        lead: item.lead ?? '',
        space: item.space || 'Research',
        docType: item.docType || 'block',
        tags: item.tags ?? [],
        isFavorite: item.isFavorite ?? false,
        status: item.status ?? 'draft',
        blocks: item.blocks,
        docData: item.docData,
      });
      importedNotes.push(created);
    }

    return {
      success: true,
      importedSpaces,
      importedNotes: importedNotes.length,
      notes: importedNotes,
    };
  }

  private latexData(data: unknown): { version: number; source: string } {
    if (data == null) return { version: 1, source: '' };
    const source = (data as { source?: unknown }).source;
    if (typeof source !== 'string' || source.length > 300_000) {
      throw new BadRequestException('El documento LaTeX debe contener source (máximo 300 000 caracteres).');
    }
    return { version: 1, source };
  }

  // --- Métodos de delegación de Bloques (NoteBlocksService) para compatibilidad hacia atrás ---

  async addBlock(noteId: string, userId: string, createBlockDto: CreateBlockDto) {
    return this.noteBlocksService.addBlock(noteId, userId, createBlockDto);
  }

  async updateBlock(
    noteId: string,
    blockId: string,
    userId: string,
    updateBlockDto: UpdateBlockDto,
  ) {
    return this.noteBlocksService.updateBlock(noteId, blockId, userId, updateBlockDto);
  }

  async removeBlock(noteId: string, blockId: string, userId: string) {
    return this.noteBlocksService.removeBlock(noteId, blockId, userId);
  }

  async reorderBlocks(
    noteId: string,
    userId: string,
    reorderDto: ReorderBlocksDto,
  ) {
    return this.noteBlocksService.reorderBlocks(noteId, userId, reorderDto);
  }
}
