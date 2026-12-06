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
  await fs.mkdir(path.dirname(target), { recursive: true });
  await writeDocumentAtomically(target, JSON.stringify(content));
  return file;
}

export async function readNoteContent(
  id: string,
  file: string,
): Promise<NoteContent> {
  return JSON.parse(await fs.readFile(contentPath(id, file), 'utf8'));
}

export async function unlinkNoteContent(id: string, file: string) {
  await fs.rm(contentPath(id, file), { force: true });
}

export function needsContentFile(type: string, content: NoteContent) {
  return (
    type === 'block' ||
    type === 'latex' ||
    content.blocks.length > 0 ||
    content.docData != null
  );
}
