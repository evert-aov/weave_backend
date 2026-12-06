import { privateDocumentBucket } from './private-document-bucket';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { writeDocumentAtomically } from './atomic-document-file';
import { documentsDirectory } from './note-content-files';
import type { Block } from '../entities/block.entity';
import type { NoteStatus } from '../entities/note.entity';

export interface NoteVersionSnapshotPayload {
  title: string;
  lead: string;
  space: string;
  docType: string;
  tags: string[];
  isFavorite: boolean;
  status: NoteStatus;
  blocks: Block[];
  docData: unknown;
}

const SAFE_NOTE_ID_RE = /^[a-f\d]{24}$/i;
const SAFE_SNAPSHOT_FILE_RE = /^ver-[a-f\d-]{36}\.json$/;

function assertNoteId(noteId: string): void {
  if (!SAFE_NOTE_ID_RE.test(noteId)) {
    throw new Error('Identificador de nota inválido para snapshot');
  }
}

function versionsDir(noteId: string): string {
  assertNoteId(noteId);
  return path.join(documentsDirectory(), '_versions', noteId);
}

function snapshotPath(noteId: string, snapshotFile: string): string {
  assertNoteId(noteId);
  if (!SAFE_SNAPSHOT_FILE_RE.test(snapshotFile)) {
    throw new Error('Referencia de snapshot inválida');
  }
  return path.join(versionsDir(noteId), snapshotFile);
}

export async function writeVersionSnapshot(
  noteId: string,
  payload: NoteVersionSnapshotPayload,
): Promise<{ snapshotFile: string; sizeBytes: number }> {
  const snapshotFile = `ver-${randomUUID()}.json`;
  const target = snapshotPath(noteId, snapshotFile);
  const serialized = JSON.stringify(payload);
  const bucket = privateDocumentBucket();
  if (bucket) {
    await bucket.write(`_versions/${noteId}/${snapshotFile}`, Buffer.from(serialized));
  } else {
    await fs.mkdir(path.dirname(target), { recursive: true });
    await writeDocumentAtomically(target, serialized);
  }
  return { snapshotFile, sizeBytes: Buffer.byteLength(serialized, 'utf8') };
}

export async function readVersionSnapshot(
  noteId: string,
  snapshotFile: string,
): Promise<NoteVersionSnapshotPayload> {
  const target = snapshotPath(noteId, snapshotFile);
  const bucket = privateDocumentBucket();
  if (bucket) {
    const bytes = await bucket.read(`_versions/${noteId}/${snapshotFile}`);
    if (!bytes) throw new Error(`Falta la versión solicitada de ${noteId} en R2`);
    return JSON.parse(bytes.toString('utf8'));
  }
  const raw = await fs.readFile(target, 'utf8');
  return JSON.parse(raw) as NoteVersionSnapshotPayload;
}

export async function unlinkVersionSnapshot(
  noteId: string,
  snapshotFile: string,
): Promise<void> {
  const target = snapshotPath(noteId, snapshotFile);
  const bucket = privateDocumentBucket();
  if (bucket) return bucket.remove(`_versions/${noteId}/${snapshotFile}`);
  await fs.rm(target, { force: true });
}

export async function unlinkAllVersionSnapshots(noteId: string): Promise<void> {
  if (!SAFE_NOTE_ID_RE.test(noteId)) return;
  const bucket = privateDocumentBucket();
  if (bucket) return bucket.removeDirectory(`_versions/${noteId}`);
  await fs.rm(versionsDir(noteId), { recursive: true, force: true });
}
