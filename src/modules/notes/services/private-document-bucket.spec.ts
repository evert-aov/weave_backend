import { S3Client } from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DocumentStorageService } from './document-storage.service';
import {
  readNoteContent,
  unlinkNoteContent,
  writeNoteContent,
} from './note-content-files';
import {
  readVersionSnapshot,
  unlinkVersionSnapshot,
  writeVersionSnapshot,
} from './note-version-files';

describe('documentos privados en R2', () => {
  const noteId = '6ae38ca1b7a5550dc1f407ff';
  const root = mkdtempSync(join(tmpdir(), 'weave-private-'));
  const directory = join(root, 'documents');
  const originalEnv = process.env;
  const key = Buffer.alloc(32, 7);
  const prefix = 'private/recovered-documents/';
  const encryption = {
    SSECustomerAlgorithm: 'AES256',
    SSECustomerKey: key.toString('base64'),
    SSECustomerKeyMD5: createHash('md5').update(key).digest('base64'),
  };
  const send = jest.spyOn(S3Client.prototype, 'send');

  beforeAll(() => {
    process.env = {
      ...originalEnv,
      DOCUMENT_STORAGE_DIR: directory,
      R2_BUCKET_NAME: 'test',
      R2_ENDPOINT: 'https://example.test',
      R2_DOCUMENT_PREFIX: prefix,
      R2_DOCUMENT_KEY: encryption.SSECustomerKey,
      R2_ACCESS_KEY_ID: 'test',
      R2_SECRET_ACCESS_KEY: 'test',
    };
  });

  afterEach(() => {
    send.mockReset();
    expect(existsSync(directory)).toBe(false);
  });

  afterAll(() => {
    process.env = originalEnv;
    send.mockRestore();
    rmdirSync(root);
  });

  it('guarda, abre y elimina el contenido y las versiones en R2', async () => {
    const stored = new Map<string, Buffer>();
    send.mockImplementation(async (command: any) => {
      const input = command.input;
      expect(input.Bucket).toBe('test');
      switch (command.constructor.name) {
        case 'PutObjectCommand':
          expect(input).toMatchObject(encryption);
          stored.set(input.Key, input.Body);
          return {};
        case 'GetObjectCommand':
          expect(input).toMatchObject(encryption);
          return {
            Body: { transformToByteArray: async () => stored.get(input.Key) },
          };
        case 'DeleteObjectCommand':
          expect(stored.delete(input.Key)).toBe(true);
          return {};
        default:
          throw new Error('Comando inesperado');
      }
    });
    const content = { blocks: [], docData: { text: 'contenido' } };
    const file = await writeNoteContent(noteId, 'latex', content);
    expect(stored.has(prefix + noteId + '/' + file)).toBe(true);
    await expect(readNoteContent(noteId, file)).resolves.toEqual(content);
    await unlinkNoteContent(noteId, file);
    const version = {
      ...content,
      title: 'T',
      lead: '',
      space: '',
      docType: 'latex',
      tags: [],
      isFavorite: false,
      status: 'draft' as const,
    };
    const { snapshotFile } = await writeVersionSnapshot(noteId, version);
    expect(
      stored.has(prefix + '_versions/' + noteId + '/' + snapshotFile),
    ).toBe(true);
    await expect(readVersionSnapshot(noteId, snapshotFile)).resolves.toEqual(
      version,
    );
    await unlinkVersionSnapshot(noteId, snapshotFile);
    const storage = new DocumentStorageService();
    await storage.saveDocument(noteId, 'doc', content);
    expect(stored.has(prefix + noteId + '/doc.json')).toBe(true);
    await expect(storage.readDocument(noteId, 'doc')).resolves.toEqual(content);
  });

  it('lee el objeto anterior si el privado aún no existe', async () => {
    send
      .mockRejectedValueOnce(
        Object.assign(new Error('missing'), { name: 'NoSuchKey' }),
      )
      .mockResolvedValueOnce({
        Body: { transformToByteArray: async () => Buffer.from('{"v":1}') },
      });
    await expect(
      new DocumentStorageService().readDocument(noteId, 'doc'),
    ).resolves.toEqual({ v: 1 });
    expect(send.mock.calls[0][0].input).toMatchObject({
      Key: prefix + noteId + '/doc.json',
      ...encryption,
    });
    const legacy = send.mock.calls[1][0].input;
    expect(legacy).toMatchObject({
      Key: 'uploads/documents/' + noteId + '/doc.json',
    });
    expect(legacy).not.toHaveProperty('SSECustomerKey');
  });

  it('propaga un fallo de acceso sin sustituir el documento ni cambiar de origen', async () => {
    const denied = Object.assign(new Error('denied'), { name: 'AccessDenied' });
    send.mockRejectedValue(denied);
    const storage = new DocumentStorageService();
    await expect(storage.readDocument(noteId, 'doc')).rejects.toBe(denied);
    await expect(
      writeNoteContent(noteId, 'block', { blocks: [], docData: null }),
    ).rejects.toBe(denied);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
