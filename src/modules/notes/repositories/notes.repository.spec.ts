import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { Repository } from 'typeorm';
import { Note } from '../entities/note.entity';
import { NotesRepository } from './notes.repository';

describe('persistencia física de las notas', () => {
  const id = '123456789abcdef123456789';
  const userId = 'owner';
  const oldRoot = process.env.DOCUMENT_STORAGE_DIR;
  let root: string, row: Note, repository: NotesRepository;
  const save = jest.fn();

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(tmpdir(), 'weave-content-'));
    process.env.DOCUMENT_STORAGE_DIR = root;
    const manager = {
      findOne: async () => Object.assign(new Note(), row),
      save: save.mockReset().mockImplementation(async (note: Note) => {
        row = note;
      }),
    };
    const sql = {
      create: (data: Partial<Note>) => Object.assign(new Note(), data),
      insert: async (note: Note) => {
        row = Object.assign(new Note(), note);
      },
      manager: {
        transaction: (body: (value: typeof manager) => unknown) =>
          body(manager),
      },
    };
    repository = new NotesRepository(sql as unknown as Repository<Note>);
  });

  afterEach(async () => {
    if (oldRoot === undefined) delete process.env.DOCUMENT_STORAGE_DIR;
    else process.env.DOCUMENT_STORAGE_DIR = oldRoot;
    await fs.rm(root, { recursive: true, force: true });
  });

  it('preserva la fuente activa cuando SQL rechaza la nueva versión', async () => {
    const docData = { source: '\\alpha + β\n', version: 1 };
    await repository.create({ _id: id, userId, docType: 'latex', docData });
    const original = row.contentFile!;
    save.mockRejectedValueOnce(new Error('fallo de escritura SQL'));
    await expect(
      repository.update(id, userId, { docData: { source: 'otra versión' } }),
    ).rejects.toThrow('fallo de escritura SQL');
    expect(await fs.readdir(path.join(root, id))).toEqual([original]);
    expect((await repository.findByIdAndUser(id, userId))?.docData).toEqual(
      docData,
    );
  });

  it('conserva el JSON al renombrar y publica una versión nueva al editar los bloques', async () => {
    const block = {
      id: 'b1',
      type: 'text' as const,
      order: 0,
      content: { html: 'áβ' },
    };
    await repository.create({
      _id: id,
      userId,
      docType: 'block',
      blocks: [block],
    });
    const original = row.contentFile;
    await repository.update(id, userId, { title: 'Otro título' });
    expect(row.contentFile).toBe(original);
    await repository.update(id, userId, { blocks: [] });
    expect(row.contentFile).not.toBe(original);
    expect(await fs.readdir(path.join(root, id))).toEqual([row.contentFile]);
    expect((await repository.findByIdAndUser(id, userId))?.blocks).toEqual([]);
  });
});
