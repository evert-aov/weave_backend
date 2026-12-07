import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { newRecordId } from '../../../database/record';
import { NoteVersion, type NoteVersionSource } from '../entities/note-version.entity';
import { NotesRepository } from '../repositories/notes.repository';
import { SpecializedDocumentsService } from './specialized-documents.service';
import { extractSearchableText } from './note-text-extractor';
import {
  areSnapshotsIdentical,
  readVersionSnapshot,
  unlinkAllVersionSnapshots,
  unlinkVersionSnapshot,
  writeVersionSnapshot,
  type NoteVersionSnapshotPayload,
} from './note-version-files';

const AUTO_SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;
const MAX_AUTO_SNAPSHOTS_PER_NOTE = 30;

@Injectable()
export class NoteVersionsService {
  private readonly logger = new Logger(NoteVersionsService.name);

  constructor(
    @InjectRepository(NoteVersion)
    private readonly versionsRepo: Repository<NoteVersion>,
    private readonly notesRepository: NotesRepository,
    private readonly specializedDocsService: SpecializedDocumentsService,
  ) {}

  async listVersions(noteId: string, userId: string) {
    const note = await this.notesRepository.findByIdAndUser(noteId, userId);
    if (!note) throw new NotFoundException('Note not found');

    return this.versionsRepo.find({
      where: { noteId, userId },
      order: { createdAt: 'DESC' },
    });
  }

  async createSnapshot(
    noteId: string,
    userId: string,
    options: { label?: string; source?: NoteVersionSource; force?: boolean } = {},
  ): Promise<NoteVersion & { unchanged?: boolean }> {
    const rawNote = await this.notesRepository.findByIdAndUser(noteId, userId);
    if (!rawNote) throw new NotFoundException('Note not found');
    const note = await this.specializedDocsService.hydrateDocument({ ...rawNote });

    const payload: NoteVersionSnapshotPayload = {
      title: note.title || 'Untitled note',
      lead: note.lead || '',
      space: note.space || 'Research',
      docType: note.docType || 'block',
      tags: Array.isArray(note.tags) ? note.tags : [],
      isFavorite: Boolean(note.isFavorite),
      status: note.status || 'draft',
      blocks: Array.isArray(note.blocks) ? note.blocks : [],
      docData: note.docData ?? null,
    };

    if (!options.force) {
      const latest = await this.versionsRepo.findOne({
        where: { noteId, userId },
        order: { createdAt: 'DESC' },
      });
      if (latest) {
        try {
          const latestPayload = await readVersionSnapshot(noteId, latest.snapshotFile);
          if (areSnapshotsIdentical(latestPayload, payload)) {
            return Object.assign(latest, { unchanged: true });
          }
        } catch {
          // Si el archivo del snapshot anterior no está disponible, se genera uno nuevo.
        }
      }
    }

    const { snapshotFile, sizeBytes } = await writeVersionSnapshot(noteId, payload);
    const plainText = extractSearchableText(payload);
    const source = options.source ?? 'manual';
    const label = (options.label ?? '').trim();

    const record = this.versionsRepo.create({
      _id: newRecordId(),
      noteId,
      userId,
      label,
      source,
      title: payload.title,
      docType: payload.docType,
      snapshotFile,
      sizeBytes,
      excerpt: plainText.slice(0, 280),
    });

    await this.versionsRepo.insert(record);

    if (source === 'auto') {
      await this.pruneAutoSnapshots(noteId, userId);
    }

    return record;
  }

  async maybeCreateAutoSnapshot(noteId: string, userId: string): Promise<void> {
    try {
      const latest = await this.versionsRepo.findOne({
        where: { noteId, userId },
        order: { createdAt: 'DESC' },
      });
      if (latest && Date.now() - latest.createdAt.getTime() < AUTO_SNAPSHOT_INTERVAL_MS) {
        return;
      }
      await this.createSnapshot(noteId, userId, { source: 'auto' });
    } catch (err) {
      this.logger.warn(`No se pudo crear snapshot automático para ${noteId}: ${err}`);
    }
  }

  async getVersionDetail(noteId: string, versionId: string, userId: string) {
    const version = await this.versionsRepo.findOne({
      where: { _id: versionId, noteId, userId },
    });
    if (!version) throw new NotFoundException('Version not found');

    const payload = await readVersionSnapshot(noteId, version.snapshotFile);
    const plainText = extractSearchableText(payload);

    return {
      ...version,
      plainText,
      blocksCount: Array.isArray(payload.blocks) ? payload.blocks.length : 0,
    };
  }

  async restoreVersion(noteId: string, versionId: string, userId: string) {
    const version = await this.versionsRepo.findOne({
      where: { _id: versionId, noteId, userId },
    });
    if (!version) throw new NotFoundException('Version not found');

    const snapshot = await readVersionSnapshot(noteId, version.snapshotFile);

    // Respaldo de seguridad del estado actual antes de sobrescribir.
    await this.createSnapshot(noteId, userId, {
      source: 'restore',
      label: `Previo a restaurar (${version.label || version.createdAt.toISOString()})`,
      force: true,
    });

    const docType = snapshot.docType || 'block';
    const searchText = extractSearchableText({
      docType,
      blocks: snapshot.blocks,
      docData: snapshot.docData,
    });

    let docUrl: string | undefined;
    let memoryDocData: unknown = snapshot.docData;

    if (docType !== 'block' && docType !== 'latex' && snapshot.docData != null) {
      const savedSpec = await this.specializedDocsService.updateSpecializedDocument(
        noteId,
        docType,
        snapshot.docData,
        snapshot.title,
      );
      if (savedSpec.docUrl) docUrl = savedSpec.docUrl;
      memoryDocData = savedSpec.memoryDocData;
    }

    const updated = await this.notesRepository.update(noteId, userId, {
      title: snapshot.title,
      lead: snapshot.lead,
      space: snapshot.space,
      tags: snapshot.tags,
      isFavorite: snapshot.isFavorite,
      status: snapshot.status,
      searchText,
      ...(docUrl ? { docUrl } : {}),
      blocks: docType === 'block' ? snapshot.blocks : [],
      docData: docType === 'latex' ? snapshot.docData : null,
    });

    if (!updated) throw new NotFoundException('Note not found');

    const { contentFile, ...rest } = updated;
    if (docType !== 'block' && docType !== 'latex') {
      rest.docData = memoryDocData;
    }
    return rest;
  }

  async cleanupNoteVersions(noteId: string, userId: string): Promise<void> {
    await this.versionsRepo.delete({ noteId, userId });
    await unlinkAllVersionSnapshots(noteId);
  }

  private async pruneAutoSnapshots(noteId: string, userId: string): Promise<void> {
    const autos = await this.versionsRepo.find({
      where: { noteId, userId, source: 'auto' },
      order: { createdAt: 'DESC' },
    });
    if (autos.length <= MAX_AUTO_SNAPSHOTS_PER_NOTE) return;

    const obsolete = autos.slice(MAX_AUTO_SNAPSHOTS_PER_NOTE);
    for (const item of obsolete) {
      await this.versionsRepo.delete({ _id: item._id, userId });
      await unlinkVersionSnapshot(noteId, item.snapshotFile).catch(() => {});
    }
  }
}
