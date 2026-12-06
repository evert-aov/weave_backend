import { privateDocumentBucket } from './private-document-bucket';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { writeDocumentAtomically } from './atomic-document-file';
import type { Block } from '../entities/block.entity';

export function documentsDirectory() {
  return path.resolve(process.env.DOCUMENT_STORAGE_DIR || 'uploads/documents');
}

export interface NoteContent {
  blocks: Block[];
  docData: unknown;
}

function contentPath(id: string, file: string) {
  if (
    !/^[a-f\d]{24}$/i.test(id) ||
    !/^(block|latex)-[a-f\d-]{36}\.json$/.test(file)
  )
    throw new Error('Referencia de contenido inválida');
  return path.join(documentsDirectory(), id, file);
}

// La fila SQL selecciona una versión completa. Un rollback conserva su archivo anterior.
export async function writeNoteContent(
  id: string,
  type: string,
  content: NoteContent,
) {
  const file = `${type === 'latex' ? 'latex' : 'block'}-${randomUUID()}.json`;
  const target = contentPath(id, file);
  const bucket = privateDocumentBucket();
  if (bucket) {
    await bucket.write(`${id}/${file}`, Buffer.from(JSON.stringify(content)));
    return file;
  }
  await fs.mkdir(path.dirname(target), { recursive: true });
  await writeDocumentAtomically(target, JSON.stringify(content));
  return file;
}

export async function readNoteContent(
  id: string,
  file: string,
): Promise<NoteContent> {
  const target = contentPath(id, file);
  const bucket = privateDocumentBucket();
  if (bucket) {
    const bytes = await bucket.read(`${id}/${file}`);
    if (!bytes) throw new Error(`Falta el contenido de la nota ${id} en R2`);
    return JSON.parse(bytes.toString('utf8'));
  }
  return JSON.parse(await fs.readFile(target, 'utf8'));
}

export async function unlinkNoteContent(id: string, file: string) {
  const target = contentPath(id, file);
  const bucket = privateDocumentBucket();
  if (bucket) return bucket.remove(`${id}/${file}`);
  await fs.rm(target, { force: true });
}

export function needsContentFile(type: string, content: NoteContent) {
  return (
    type === 'block' ||
    type === 'latex' ||
    content.blocks.length > 0 ||
    content.docData != null
  );
}
