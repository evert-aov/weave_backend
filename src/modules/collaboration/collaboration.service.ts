import { randomBytes } from 'node:crypto';
import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { newRecordId } from '../../database/record';
import { NotesRepository } from '../notes/repositories/notes.repository';
import { SpecializedDocumentsService } from '../notes/services/specialized-documents.service';
import { NoteShare } from './entities/note-share.entity';
import { NoteComment } from './entities/note-comment.entity';
import {
  CreateCommentDto,
  CreateNoteShareDto,
  CreateSharedCommentDto,
  UpdateCommentDto,
} from './dto/collaboration.dto';

@Injectable()
export class CollaborationService {
  constructor(
    @InjectRepository(NoteShare)
    private readonly sharesRepo: Repository<NoteShare>,
    @InjectRepository(NoteComment)
    private readonly commentsRepo: Repository<NoteComment>,
    private readonly notesRepository: NotesRepository,
    @Optional()
    private readonly specializedDocsService?: SpecializedDocumentsService,
  ) {}

  private async ensureOwnedNote(userId: string, noteId: string) {
    const note = await this.notesRepository.findByIdAndUser(noteId, userId);
    if (!note) throw new NotFoundException('Documento no encontrado.');
    return note;
  }

  async listShares(userId: string, noteId: string): Promise<NoteShare[]> {
    await this.ensureOwnedNote(userId, noteId);
    return this.sharesRepo.find({
      where: { noteId, ownerId: userId, isActive: true },
      order: { createdAt: 'DESC' },
    });
  }

  async createShare(
    userId: string,
    noteId: string,
    dto: CreateNoteShareDto,
  ): Promise<NoteShare> {
    await this.ensureOwnedNote(userId, noteId);
    const expiresAt = dto.expiresInDays
      ? new Date(Date.now() + dto.expiresInDays * 24 * 60 * 60 * 1000)
      : null;

    const entity = this.sharesRepo.create({
      _id: newRecordId(),
      noteId,
      ownerId: userId,
      token: randomBytes(24).toString('hex'),
      permission: dto.permission,
      isActive: true,
      expiresAt,
    });
    return this.sharesRepo.save(entity);
  }

  async revokeShare(
    userId: string,
    noteId: string,
    shareId: string,
  ): Promise<{ revoked: boolean }> {
    await this.ensureOwnedNote(userId, noteId);
    const existing = await this.sharesRepo.findOne({
      where: { _id: shareId, noteId, ownerId: userId },
    });
    if (!existing) throw new NotFoundException('Enlace compartido no encontrado.');
    existing.isActive = false;
    await this.sharesRepo.save(existing);
    return { revoked: true };
  }

  async listCommentsForOwner(userId: string, noteId: string): Promise<NoteComment[]> {
    await this.ensureOwnedNote(userId, noteId);
    return this.commentsRepo.find({
      where: { noteId },
      order: { createdAt: 'ASC' },
    });
  }

  async createCommentForOwner(
    userId: string,
    authorName: string,
    noteId: string,
    dto: CreateCommentDto,
  ): Promise<NoteComment> {
    await this.ensureOwnedNote(userId, noteId);
    const entity = this.commentsRepo.create({
      _id: newRecordId(),
      noteId,
      parentId: dto.parentId?.trim() || null,
      anchorId: dto.anchorId?.trim() || null,
      anchorQuote: dto.anchorQuote?.trim() || null,
      authorUserId: userId,
      authorName: authorName.trim() || 'Propietario',
      content: dto.content.trim(),
      resolved: false,
    });
    return this.commentsRepo.save(entity);
  }

  async updateCommentForOwner(
    userId: string,
    noteId: string,
    commentId: string,
    dto: UpdateCommentDto,
  ): Promise<NoteComment> {
    await this.ensureOwnedNote(userId, noteId);
    const comment = await this.commentsRepo.findOne({
      where: { _id: commentId, noteId },
    });
    if (!comment) throw new NotFoundException('Comentario no encontrado.');

    if (dto.resolved !== undefined) comment.resolved = dto.resolved;
    if (dto.content !== undefined) comment.content = dto.content.trim();
    return this.commentsRepo.save(comment);
  }

  async deleteCommentForOwner(
    userId: string,
    noteId: string,
    commentId: string,
  ): Promise<{ deleted: boolean }> {
    await this.ensureOwnedNote(userId, noteId);
    const comment = await this.commentsRepo.findOne({
      where: { _id: commentId, noteId },
    });
    if (!comment) throw new NotFoundException('Comentario no encontrado.');

    await this.commentsRepo.delete({ parentId: commentId, noteId });
    await this.commentsRepo.delete({ _id: commentId, noteId });
    return { deleted: true };
  }

  private async resolveActiveShare(token: string): Promise<NoteShare> {
    const share = await this.sharesRepo.findOne({
      where: { token: token.trim(), isActive: true },
    });
    if (!share) throw new NotFoundException('Enlace compartido inválido o revocado.');
    if (share.expiresAt && share.expiresAt.getTime() < Date.now()) {
      throw new NotFoundException('Este enlace compartido ha expirado.');
    }
    return share;
  }

  async getSharedDocument(token: string) {
    const share = await this.resolveActiveShare(token);
    const rawNote = await this.notesRepository.findByIdAndUser(share.noteId, share.ownerId);
    if (!rawNote) throw new NotFoundException('El documento compartido ya no está disponible.');

    const { contentFile: _ignored, ...noteObj } = rawNote as typeof rawNote & {
      contentFile?: string | null;
    };
    const hydrated = this.specializedDocsService
      ? await this.specializedDocsService.hydrateDocument(noteObj)
      : noteObj;

    const comments = await this.commentsRepo.find({
      where: { noteId: share.noteId },
      order: { createdAt: 'ASC' },
    });

    return {
      permission: share.permission,
      expiresAt: share.expiresAt,
      note: {
        _id: hydrated._id,
        title: hydrated.title,
        lead: hydrated.lead,
        docType: hydrated.docType,
        tags: hydrated.tags || [],
        blocks: hydrated.blocks || [],
        docData: hydrated.docData ?? null,
        updatedAt: hydrated.updatedAt,
      },
      comments,
    };
  }

  async addSharedComment(
    token: string,
    dto: CreateSharedCommentDto,
  ): Promise<NoteComment> {
    const share = await this.resolveActiveShare(token);
    if (share.permission !== 'comment') {
      throw new ForbiddenException('Este enlace solo permite lectura.');
    }

    const entity = this.commentsRepo.create({
      _id: newRecordId(),
      noteId: share.noteId,
      parentId: dto.parentId?.trim() || null,
      anchorId: dto.anchorId?.trim() || null,
      anchorQuote: dto.anchorQuote?.trim() || null,
      authorUserId: null,
      authorName: dto.authorName.trim(),
      content: dto.content.trim(),
      resolved: false,
    });
    return this.commentsRepo.save(entity);
  }
}
