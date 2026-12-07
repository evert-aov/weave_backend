import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { NoteVersionsService } from './note-versions.service';
import { NoteVersion } from '../entities/note-version.entity';
import { NotesRepository } from '../repositories/notes.repository';
import { SpecializedDocumentsService } from './specialized-documents.service';

describe('NoteVersionsService', () => {
  const noteId = '123456789abcdef123456789';
  const userId = 'user-1';
  const oldRoot = process.env.DOCUMENT_STORAGE_DIR;
  let root: string;
  let storedVersions: NoteVersion[];
  let versionsRepo: Partial<Repository<NoteVersion>>;
  let notesRepository: Partial<NotesRepository>;
  let specializedDocsService: Partial<SpecializedDocumentsService>;
  let service: NoteVersionsService;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(tmpdir(), 'weave-versions-'));
    process.env.DOCUMENT_STORAGE_DIR = root;
    storedVersions = [];

    versionsRepo = {
      create: jest.fn((data) => Object.assign(new NoteVersion(), data)),
      insert: jest.fn(async (record: NoteVersion) => {
        const now = new Date();
        record.createdAt = record.createdAt || now;
        record.updatedAt = now;
        storedVersions.unshift(record);
        return { identifiers: [{ _id: record._id }], generatedMaps: [], raw: [] } as any;
      }),
      find: jest.fn(async (opts: any) => {
        const source = opts?.where?.source;
        return storedVersions.filter(
          (v) =>
            v.noteId === opts.where.noteId &&
            v.userId === opts.where.userId &&
            (!source || v.source === source),
        );
      }),
      findOne: jest.fn(async (opts: any) => {
        if (opts?.where?._id) {
          return (
            storedVersions.find(
              (v) =>
                v._id === opts.where._id &&
                v.noteId === opts.where.noteId &&
                v.userId === opts.where.userId,
            ) ?? null
          );
        }
        return storedVersions[0] ?? null;
      }),
      delete: jest.fn(async (criteria: any) => {
        storedVersions = storedVersions.filter((v) =>
          criteria._id ? v._id !== criteria._id : v.noteId !== criteria.noteId,
        );
        return { affected: 1, raw: [] } as any;
      }),
    };

    notesRepository = {
      findByIdAndUser: jest.fn().mockResolvedValue({
        _id: noteId,
        userId,
        title: 'Documento Base',
        lead: 'Resumen',
        space: 'Research',
        docType: 'block',
        tags: ['v1'],
        isFavorite: false,
        status: 'draft',
        blocks: [
          { id: 'b1', type: 'text', order: 0, content: { html: '<p>Contenido v1</p>' } },
        ],
        docData: null,
      }),
      update: jest.fn().mockImplementation(async (_id, _uid, patch) => ({
        _id,
        userId,
        ...patch,
      })),
    };

    specializedDocsService = {
      hydrateDocument: jest.fn(async (n) => n),
      updateSpecializedDocument: jest.fn().mockResolvedValue({
        docUrl: '/uploads/documents/note/doc.json',
        memoryDocData: {},
      }),
    };

    service = new NoteVersionsService(
      versionsRepo as Repository<NoteVersion>,
      notesRepository as NotesRepository,
      specializedDocsService as SpecializedDocumentsService,
    );
  });

  afterEach(async () => {
    if (oldRoot === undefined) delete process.env.DOCUMENT_STORAGE_DIR;
    else process.env.DOCUMENT_STORAGE_DIR = oldRoot;
    await fs.rm(root, { recursive: true, force: true });
  });

  it('creates manual snapshot, reads detail and restores with safety backup', async () => {
    const snap = await service.createSnapshot(noteId, userId, {
      label: 'Antes de cambios',
      source: 'manual',
    });
    expect(snap.source).toBe('manual');
    expect(snap.label).toBe('Antes de cambios');
    expect(snap.sizeBytes).toBeGreaterThan(0);

    const detail = await service.getVersionDetail(noteId, snap._id, userId);
    expect(detail.plainText).toContain('Contenido v1');

    const restored = await service.restoreVersion(noteId, snap._id, userId);
    expect(restored.title).toBe('Documento Base');
    expect(storedVersions.some((v) => v.source === 'restore')).toBe(true);
    expect(notesRepository.update).toHaveBeenCalled();
  });

  it('throttles auto snapshots within 5 minutes and prunes beyond 30', async () => {
    await service.maybeCreateAutoSnapshot(noteId, userId);
    expect(storedVersions).toHaveLength(1);

    // Within 5 min -> skipped
    await service.maybeCreateAutoSnapshot(noteId, userId);
    expect(storedVersions).toHaveLength(1);

    // Backdate latest and generate 31 distinct auto snapshots -> pruned to 30
    for (let i = 0; i < 31; i++) {
      storedVersions[0].createdAt = new Date(Date.now() - 10 * 60 * 1000);
      (notesRepository.findByIdAndUser as jest.Mock).mockResolvedValueOnce({
        _id: noteId,
        userId,
        title: 'Documento Base',
        lead: 'Resumen',
        space: 'Research',
        docType: 'block',
        tags: ['v1'],
        isFavorite: false,
        status: 'draft',
        blocks: [
          { id: 'b1', type: 'text', order: 0, content: { html: `<p>Contenido cambio ${i}</p>` } },
        ],
        docData: null,
      });
      await service.maybeCreateAutoSnapshot(noteId, userId);
    }
    const autoCount = storedVersions.filter((v) => v.source === 'auto').length;
    expect(autoCount).toBe(30);
  });

  it('skips creating a new version when document content is identical to latest snapshot', async () => {
    const first = await service.createSnapshot(noteId, userId, {
      label: 'Inicial',
      source: 'manual',
    });
    expect(storedVersions).toHaveLength(1);
    expect(first.unchanged).toBeUndefined();

    // Even after 10 minutes, identical content (e.g., added space & removed, or Ctrl+Z) must NOT create a new version
    storedVersions[0].createdAt = new Date(Date.now() - 10 * 60 * 1000);
    await service.maybeCreateAutoSnapshot(noteId, userId);
    expect(storedVersions).toHaveLength(1);

    // Manual snapshot with identical content returns latest with unchanged: true
    const duplicate = await service.createSnapshot(noteId, userId, {
      label: 'Duplicado',
      source: 'manual',
    });
    expect(duplicate._id).toBe(first._id);
    expect(duplicate.unchanged).toBe(true);
    expect(storedVersions).toHaveLength(1);

    // Once real content changes, a new version IS created
    (notesRepository.findByIdAndUser as jest.Mock).mockResolvedValueOnce({
      _id: noteId,
      userId,
      title: 'Documento Base',
      lead: 'Resumen',
      space: 'Research',
      docType: 'block',
      tags: ['v1'],
      isFavorite: false,
      status: 'draft',
      blocks: [
        { id: 'b1', type: 'text', order: 0, content: { html: '<p>Contenido v2 real</p>' } },
      ],
      docData: null,
    });
    const second = await service.createSnapshot(noteId, userId, {
      label: 'Cambio real',
      source: 'manual',
    });
    expect(second._id).not.toBe(first._id);
    expect(second.unchanged).toBeUndefined();
    expect(storedVersions).toHaveLength(2);
  });

  it('throws NotFoundException when note or version does not belong to user', async () => {
    (notesRepository.findByIdAndUser as jest.Mock).mockResolvedValueOnce(null);
    await expect(service.listVersions(noteId, 'other-user')).rejects.toThrow(NotFoundException);
    await expect(service.getVersionDetail(noteId, 'missing', userId)).rejects.toThrow(NotFoundException);
  });
});
