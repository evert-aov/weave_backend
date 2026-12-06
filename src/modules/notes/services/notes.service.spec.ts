import { Test, TestingModule } from '@nestjs/testing';
import { NotesService } from './notes.service';
import { NotesRepository } from '../repositories/notes.repository';
import { SpecializedDocumentsService } from './specialized-documents.service';
import { NoteBlocksService } from './note-blocks.service';
import { NoteVersionsService } from './note-versions.service';
import { NoteLinksService } from './note-links.service';
import { SpacesService } from '../../spaces/services/spaces.service';
import { NotFoundException } from '@nestjs/common';

describe('NotesService', () => {
  let service: NotesService;
  let notesRepository: Partial<NotesRepository>;
  let specializedDocsService: Partial<SpecializedDocumentsService>;
  let noteBlocksService: Partial<NoteBlocksService>;
  let noteVersionsService: Partial<NoteVersionsService>;
  let noteLinksService: Partial<NoteLinksService>;
  let spacesService: Partial<SpacesService>;

  const mockNote = {
    _id: 'note-1',
    userId: 'user-1',
    title: 'Test Note',
    lead: 'Test lead',
    space: 'Research',
    tags: ['ai'],
    isFavorite: false,
    status: 'draft' as const,
    blocks: [
      {
        id: 'b-1',
        type: 'text' as const,
        order: 0,
        content: { html: '<p>Hello</p>' },
        metadata: {},
      },
    ],
  };

  beforeEach(async () => {
    notesRepository = {
      findAllByUser: jest.fn().mockResolvedValue([mockNote]),
      hasNotes: jest.fn().mockResolvedValue(true),
      findByIdAndUser: jest.fn().mockResolvedValue(mockNote),
      findByIdAndUserIncludingDeleted: jest.fn().mockResolvedValue(mockNote),
      findTrashByUser: jest.fn().mockResolvedValue([{ ...mockNote, deletedAt: new Date() }]),
      searchByUser: jest.fn().mockResolvedValue([{ ...mockNote, snippet: 'Hello' }]),
      create: jest.fn().mockResolvedValue(mockNote),
      update: jest.fn().mockImplementation((id, userId, data) =>
        Promise.resolve({ ...mockNote, ...data }),
      ),
      softDelete: jest.fn().mockResolvedValue(true),
      restoreFromTrash: jest.fn().mockResolvedValue(true),
      hardDelete: jest.fn().mockResolvedValue(true),
      delete: jest.fn().mockResolvedValue(true),
    };

    specializedDocsService = {
      hydrateDocument: jest.fn().mockImplementation((n) => Promise.resolve(n)),
      createSpecializedDocument: jest.fn().mockResolvedValue({
        docUrl: '/uploads/documents/note-1_sheet.json',
        initialDocData: {},
      }),
      updateSpecializedDocument: jest.fn().mockResolvedValue({
        docUrl: '/uploads/documents/note-1_sheet.json',
        memoryDocData: {},
      }),
      readSpecializedDocument: jest.fn().mockResolvedValue({}),
      deleteSpecializedDocument: jest.fn().mockResolvedValue(undefined),
    };

    noteBlocksService = {
      addBlock: jest.fn().mockResolvedValue(mockNote),
      updateBlock: jest.fn().mockResolvedValue(mockNote),
      removeBlock: jest.fn().mockResolvedValue(mockNote),
      reorderBlocks: jest.fn().mockResolvedValue(mockNote),
    };

    noteVersionsService = {
      maybeCreateAutoSnapshot: jest.fn().mockResolvedValue(undefined),
      cleanupNoteVersions: jest.fn().mockResolvedValue(undefined),
    };

    noteLinksService = {
      syncLinks: jest.fn().mockResolvedValue(undefined),
      getBacklinks: jest.fn().mockResolvedValue([]),
      getGraph: jest.fn().mockResolvedValue({ nodes: [], edges: [] }),
    };

    spacesService = {
      getSpaces: jest.fn().mockResolvedValue([
        { _id: 'sp-1', name: 'Research', path: 'Research', color: 'indigo', icon: 'folder' },
      ]),
      createSpace: jest.fn().mockResolvedValue({
        _id: 'sp-2',
        name: 'NewSpace',
        path: 'NewSpace',
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotesService,
        { provide: NotesRepository, useValue: notesRepository },
        { provide: SpecializedDocumentsService, useValue: specializedDocsService },
        { provide: NoteBlocksService, useValue: noteBlocksService },
        { provide: NoteVersionsService, useValue: noteVersionsService },
        { provide: NoteLinksService, useValue: noteLinksService },
        { provide: SpacesService, useValue: spacesService },
      ],
    }).compile();

    service = module.get<NotesService>(NotesService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should get notes by user', async () => {
    const notes = await service.getNotes('user-1');
    expect(notes).toHaveLength(1);
    expect(notesRepository.findAllByUser).toHaveBeenCalledWith('user-1', undefined);
  });

  it('should return navigation summaries without hydrating files or including editable data', async () => {
    (notesRepository.findAllByUser as jest.Mock).mockResolvedValue([
      { ...mockNote, docType: 'slide', docData: { base64: 'LARGE_PPTX_PAYLOAD' } },
    ]);
    const notes = await service.getNotes('user-1', 'Research', true);
    expect(notesRepository.findAllByUser).toHaveBeenCalledWith('user-1', 'Research', true);
    expect(specializedDocsService.hydrateDocument).not.toHaveBeenCalled();
    expect(notes[0]).toMatchObject({ _id: 'note-1', title: 'Test Note', docType: 'slide' });
    expect(notes[0]).not.toHaveProperty('blocks');
    expect(notes[0]).not.toHaveProperty('docData');
  });

  it('should keep full document loading available for existing consumers', async () => {
    await service.getNotes('user-1');
    expect(specializedDocsService.hydrateDocument).toHaveBeenCalledTimes(1);
    await service.getNoteById('note-1', 'user-1');
    expect(specializedDocsService.hydrateDocument).toHaveBeenCalledTimes(2);
  });

  it('should preserve the welcome note for new users without exposing its blocks in summary mode', async () => {
    (notesRepository.findAllByUser as jest.Mock).mockResolvedValue([]);
    (notesRepository.hasNotes as jest.Mock).mockResolvedValue(false);
    const notes = await service.getNotes('user-1', 'Research', true);
    expect(notesRepository.create).toHaveBeenCalledTimes(1);
    expect(notes).toHaveLength(1);
    expect(notes[0]).not.toHaveProperty('blocks');
    expect(specializedDocsService.hydrateDocument).not.toHaveBeenCalled();
  });

  it('should create note with default block when none provided', async () => {
    await service.createNote('user-1', {
      title: 'New Note',
    });
    expect(notesRepository.create).toHaveBeenCalled();
  });

  it('creates empty LaTeX documents through the private note content repository', async () => {
    (notesRepository.create as jest.Mock).mockImplementation(data => Promise.resolve(data));
    const note = await service.createNote('user-1', { title:'Física', docType:'latex' });
    expect(note.docData).toEqual({version:1,source:''}); expect(note.blocks).toEqual([]);
    expect(note.docUrl).toBeUndefined(); expect(specializedDocsService.createSpecializedDocument).not.toHaveBeenCalled();
  });

  it('updates and clears LaTeX source through the note repository, preserving ownership', async () => {
    (notesRepository.findByIdAndUser as jest.Mock).mockResolvedValue({...mockNote,docType:'latex',docData:{version:1,source:'old'}});
    const source = '\\documentclass{article}\n\\begin{document}Texto\\end{document}';
    const note = await service.updateNote('note-1','user-1',{docData:{version:1,source}});
    expect(note.docData.source).toBe(source);
    expect(notesRepository.update).toHaveBeenCalledWith('note-1','user-1',expect.objectContaining({docData:{version:1,source}}));
    expect(specializedDocsService.updateSpecializedDocument).not.toHaveBeenCalled();
    const cleared = await service.updateNote('note-1','user-1',{docData:{source:''}}); expect(cleared.docData.source).toBe('');
    await service.deleteNote('note-1','user-1'); expect(specializedDocsService.deleteSpecializedDocument).not.toHaveBeenCalled();
    await expect(service.updateNote('note-1','user-1',{docData:{source:'x'.repeat(300001)}})).rejects.toThrow('máximo');
  });

  it('should add a block to note', async () => {
    const updated = await service.addBlock('note-1', 'user-1', {
      id: 'b-2',
      type: 'latex',
      content: { formula: 'E=mc^2' },
    });
    expect(updated).toBeDefined();
    expect(noteBlocksService.addBlock).toHaveBeenCalled();
  });

  it('should throw NotFoundException if note not found on delete', async () => {
    (notesRepository.findByIdAndUser as jest.Mock).mockResolvedValue(null);
    await expect(service.deleteNote('invalid-id', 'user-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('soft-deletes, lists trash, restores and permanently deletes notes', async () => {
    const moved = await service.deleteNote('note-1', 'user-1');
    expect(moved).toEqual({ success: true, message: 'Note moved to trash' });
    expect(notesRepository.softDelete).toHaveBeenCalledWith('note-1', 'user-1');

    const trash = await service.getTrash('user-1');
    expect(trash).toHaveLength(1);

    const restored = await service.restoreNote('note-1', 'user-1');
    expect(restored._id).toBe('note-1');
    expect(notesRepository.restoreFromTrash).toHaveBeenCalledWith('note-1', 'user-1');

    const perm = await service.permanentlyDeleteNote('note-1', 'user-1');
    expect(perm).toEqual({ success: true, message: 'Note permanently deleted' });
    expect(noteVersionsService.cleanupNoteVersions).toHaveBeenCalledWith('note-1', 'user-1');
    expect(notesRepository.hardDelete).toHaveBeenCalledWith('note-1', 'user-1');
  });

  it('searches notes and exports/imports workspace backups', async () => {
    const found = await service.searchNotes('user-1', { q: 'Hello', favorite: true });
    expect(found).toHaveLength(1);
    expect(notesRepository.searchByUser).toHaveBeenCalledWith('user-1', { q: 'Hello', favorite: true });

    const backup = await service.exportWorkspaceBackup('user-1');
    expect(backup.format).toBe('weave-workspace-backup');
    expect(backup.notes).toHaveLength(1);

    const imported = await service.importWorkspaceBackup('user-1', {
      version: 1,
      spaces: [{ name: 'NuevaCarpeta' }],
      notes: [{ title: 'Importada', space: 'NuevaCarpeta', docType: 'block', blocks: [] }],
    });
    expect(imported.importedSpaces).toBe(1);
    expect(imported.importedNotes).toBe(1);
  });
});
