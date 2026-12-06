import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { NotesService } from '../services/notes.service';
import { NoteBlocksService } from '../services/note-blocks.service';
import { NoteVersionsService } from '../services/note-versions.service';
import {
  CreateNoteDto,
  CreateNoteVersionDto,
  ImportBackupDto,
  SearchNotesQueryDto,
  UpdateNoteDto,
} from '../dto/note.dto';
import { CreateBlockDto, UpdateBlockDto, ReorderBlocksDto } from '../dto/block.dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';

/**
 * Controlador de Notas.
 * Expone endpoints REST protegidos para el ciclo de vida de los documentos.
 * Los endpoints de bloques son delegados a NoteBlocksService para asegurar compatibilidad.
 */
@ApiTags('Notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('api/notes')
export class NotesController {
  constructor(
    private readonly notesService: NotesService,
    private readonly noteBlocksService: NoteBlocksService,
    private readonly noteVersionsService: NoteVersionsService,
  ) {}

  /**
   * Obtiene la lista de notas del usuario actual, opcionalmente filtradas por espacio.
   */
  @Get()
  async getNotes(
    @CurrentUser('id') userId: string,
    @Query('space') space?: string,
    @Query('view') view?: string,
  ) {
    return this.notesService.getNotes(userId, space, view === 'summary');
  }

  /**
   * Búsqueda global Full-Text sobre título, resumen y contenido indexado.
   */
  @Get('search')
  async searchNotes(
    @CurrentUser('id') userId: string,
    @Query() query: SearchNotesQueryDto,
  ) {
    return this.notesService.searchNotes(userId, query);
  }

  /**
   * Obtiene nodos y aristas del grafo de conocimiento del usuario.
   */
  @Get('graph')
  async getKnowledgeGraph(
    @CurrentUser('id') userId: string,
    @Query('space') space?: string,
  ) {
    return this.notesService.getKnowledgeGraph(userId, space);
  }

  /**
   * Lista los documentos enviados a la papelera del usuario.
   */
  @Get('trash')
  async getTrash(@CurrentUser('id') userId: string) {
    return this.notesService.getTrash(userId);
  }

  /**
   * Vacía definitivamente la papelera del usuario.
   */
  @Delete('trash/empty')
  async emptyTrash(@CurrentUser('id') userId: string) {
    return this.notesService.emptyTrash(userId);
  }

  /**
   * Exporta un respaldo JSON completo del espacio de trabajo (o de un espacio específico).
   */
  @Get('backup/export')
  async exportBackup(
    @CurrentUser('id') userId: string,
    @Query('space') space?: string,
  ) {
    return this.notesService.exportWorkspaceBackup(userId, space);
  }

  /**
   * Importa un respaldo JSON creando los espacios faltantes y documentos aislados para el usuario.
   */
  @Post('backup/import')
  async importBackup(
    @CurrentUser('id') userId: string,
    @Body() payload: ImportBackupDto,
  ) {
    return this.notesService.importWorkspaceBackup(userId, payload);
  }

  /**
   * Crea una nueva nota para el usuario actual.
   */
  @Post()
  async createNote(
    @CurrentUser('id') userId: string,
    @Body() createNoteDto: CreateNoteDto,
  ) {
    return this.notesService.createNote(userId, createNoteDto);
  }

  /**
   * Obtiene un documento específico con todos sus bloques e hidratación especializada.
   */
  @Get(':id')
  async getNoteById(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.notesService.getNoteById(id, userId);
  }

  /**
   * Actualiza el documento completo o sus bloques.
   */
  @Put(':id')
  async updateNote(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() updateNoteDto: UpdateNoteDto,
  ) {
    return this.notesService.updateNote(id, userId, updateNoteDto);
  }

  /**
   * Envía un documento de nota a la papelera.
   */
  @Delete(':id')
  async deleteNote(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.notesService.deleteNote(id, userId);
  }

  /**
   * Restaura un documento desde la papelera.
   */
  @Post(':id/restore')
  async restoreNote(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.notesService.restoreNote(id, userId);
  }

  /**
   * Elimina definitivamente un documento (y sus snapshots/archivos).
   */
  @Delete(':id/permanent')
  async permanentlyDeleteNote(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.notesService.permanentlyDeleteNote(id, userId);
  }

  /**
   * Lista el historial de versiones de un documento.
   */
  @Get(':id/versions')
  async listVersions(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.noteVersionsService.listVersions(id, userId);
  }

  /**
   * Crea un snapshot manual nombrado del documento.
   */
  @Post(':id/versions')
  async createVersion(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() body: CreateNoteVersionDto,
  ) {
    return this.noteVersionsService.createSnapshot(id, userId, {
      label: body?.label,
      source: 'manual',
    });
  }

  /**
   * Obtiene el detalle textual de una versión para previsualización y comparación diff.
   */
  @Get(':id/versions/:versionId')
  async getVersionDetail(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Param('versionId') versionId: string,
  ) {
    return this.noteVersionsService.getVersionDetail(id, versionId, userId);
  }

  /**
   * Restaura una versión previa generando primero un respaldo de seguridad del estado actual.
   */
  @Post(':id/versions/:versionId/restore')
  async restoreVersion(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Param('versionId') versionId: string,
  ) {
    return this.noteVersionsService.restoreVersion(id, versionId, userId);
  }

  /**
   * Obtiene los documentos que enlazan hacia este documento (backlinks).
   */
  @Get(':id/backlinks')
  async getBacklinks(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.notesService.getBacklinks(userId, id);
  }

  /**
   * Agrega un nuevo bloque a una nota (compatibilidad hacia atrás).
   */
  @Post(':id/blocks')
  async addBlock(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() createBlockDto: CreateBlockDto,
  ) {
    return this.noteBlocksService.addBlock(id, userId, createBlockDto);
  }

  /**
   * Actualiza un bloque existente dentro de una nota (compatibilidad hacia atrás).
   */
  @Patch(':id/blocks/:blockId')
  async updateBlock(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Param('blockId') blockId: string,
    @Body() updateBlockDto: UpdateBlockDto,
  ) {
    return this.noteBlocksService.updateBlock(id, blockId, userId, updateBlockDto);
  }

  /**
   * Elimina un bloque dentro de una nota (compatibilidad hacia atrás).
   */
  @Delete(':id/blocks/:blockId')
  async removeBlock(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Param('blockId') blockId: string,
  ) {
    return this.noteBlocksService.removeBlock(id, blockId, userId);
  }

  /**
   * Reordena los bloques de una nota (compatibilidad hacia atrás).
   */
  @Put(':id/blocks/reorder')
  async reorderBlocks(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() reorderDto: ReorderBlocksDto,
  ) {
    return this.noteBlocksService.reorderBlocks(id, userId, reorderDto);
  }
}
