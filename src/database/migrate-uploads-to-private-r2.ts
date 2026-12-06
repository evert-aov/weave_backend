import 'reflect-metadata';
import { createHash } from 'node:crypto';
import * as path from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import { DataSource } from 'typeorm';
import { postgresOptions } from './options';
import { Note } from '../modules/notes/entities/note.entity';
import { privateDocumentBucket } from '../modules/notes/services/private-document-bucket';
import {
  decodeSheetDocument,
  encodeSheetDocument,
} from '../modules/notes/services/sheet-storage-codec';

type PlanStatus =
  | 'MIGRATE'
  | 'SKIP_IDENTICAL'
  | 'SKIP_DUPLICATE_SOURCE'
  | 'CONFLICT'
  | 'SKIP_UNRECOGNIZED';

interface MigrationEntry {
  sourceKey: string;
  targetRelKey: string | null;
  status: PlanStatus;
  reason?: string;
  sourceSha256?: string;
  targetSha256?: string;
  bytes?: number;
  contentType?: string;
}

const CONTENT_TYPES: Record<string, string> = {
  '.json': 'application/json',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
};

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function guessContentType(key: string): string {
  const ext = path.extname(key).toLowerCase();
  return CONTENT_TYPES[ext] || 'application/octet-stream';
}

function parseArgs(argv: string[]) {
  const apply = argv.includes('--apply');
  const deleteOld = argv.includes('--delete-old');
  const backendUrlArg = argv.find((a) => a.startsWith('--backend-url='))?.slice('--backend-url='.length);
  const backendBase = (
    backendUrlArg ||
    process.env.BACKEND_PUBLIC_URL ||
    (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '')
  ).replace(/\/+$/, '');

  if (deleteOld && !apply) {
    throw new Error('--delete-old solo puede usarse junto con --apply.');
  }

  return { apply, deleteOld, backendBase };
}

async function listR2Prefix(client: S3Client, bucket: string, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: token,
      }),
    );
    for (const item of page.Contents || []) {
      if (item.Key && !item.Key.endsWith('/')) keys.push(item.Key);
    }
    token = page.NextContinuationToken;
  } while (token);
  return keys;
}

async function readR2Object(client: S3Client, bucket: string, key: string): Promise<Buffer> {
  const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!res.Body) throw new Error(`Objeto vacío en R2: ${key}`);
  return Buffer.from(await res.Body.transformToByteArray());
}

/**
 * Mapea una clave bajo `uploads/` a su ruta canónica relativa dentro de `R2_DOCUMENT_PREFIX`.
 * Estructura objetivo:
 *   {noteId}/{docType}.json | presentation.pptx | (block|latex)-{uuid}.json
 *   {noteId}/assets/{filename}
 *   _shared/assets/{filename} (para adjuntos sueltos sin nota única asociada)
 */
function mapUploadKeyToPrivateRel(
  sourceKey: string,
  looseAssetToNote: Map<string, string>,
): { targetRelKey: string | null; priority: number } {
  let m = sourceKey.match(/^uploads\/documents\/([a-zA-Z0-9_-]{1,64})\/assets\/([^/]+)$/);
  if (m) return { targetRelKey: `${m[1]}/assets/${m[2]}`, priority: 1 };

  m = sourceKey.match(/^uploads\/documents\/([a-zA-Z0-9_-]{1,64})\/((?:block|latex)-[a-f\d-]{36}\.json)$/);
  if (m) return { targetRelKey: `${m[1]}/${m[2]}`, priority: 1 };

  m = sourceKey.match(/^uploads\/documents\/([a-zA-Z0-9_-]{1,64})\/(doc|sheet|canvas)\.json$/);
  if (m) return { targetRelKey: `${m[1]}/${m[2]}.json`, priority: 1 };

  m = sourceKey.match(/^uploads\/documents\/([a-zA-Z0-9_-]{1,64})\/presentation\.pptx$/);
  if (m) return { targetRelKey: `${m[1]}/presentation.pptx`, priority: 1 };

  // Formatos legados planos en uploads/documents/
  m = sourceKey.match(/^uploads\/documents\/([a-zA-Z0-9_-]{1,64})_(doc|sheet|canvas)\.json$/);
  if (m) return { targetRelKey: `${m[1]}/${m[2]}.json`, priority: 2 };

  m = sourceKey.match(/^uploads\/documents\/([a-zA-Z0-9_-]{1,64})\.pptx$/);
  if (m) return { targetRelKey: `${m[1]}/presentation.pptx`, priority: 2 };

  // Adjuntos sueltos en uploads/{filename}
  m = sourceKey.match(/^uploads\/([^/]+)$/);
  if (m) {
    const filename = m[1];
    const ownerNoteId = looseAssetToNote.get(filename);
    return {
      targetRelKey: ownerNoteId ? `${ownerNoteId}/assets/${filename}` : `_shared/assets/${filename}`,
      priority: 1,
    };
  }

  return { targetRelKey: null, priority: 99 };
}

function rewriteAssetUrlsInText(
  text: string,
  r2PublicUrl: string,
  backendBase: string,
  looseAssetToNote: Map<string, string>,
): string {
  let out = text;

  const targetPrefix = backendBase ? `${backendBase}/uploads` : '/uploads';

  // 1. Reemplazar URLs públicas de R2 (`https://pub-...r2.dev/uploads/...`) por la ruta servida por el backend
  if (r2PublicUrl) {
    const escapedPublic = r2PublicUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pubDocAssetRe = new RegExp(
      `${escapedPublic}/uploads/documents/([a-zA-Z0-9_-]{1,64})/assets/([^"'\\s<>)]+)`,
      'g',
    );
    out = out.replace(pubDocAssetRe, `${targetPrefix}/documents/$1/assets/$2`);

    const pubLooseRe = new RegExp(`${escapedPublic}/uploads/([^/"'\\s<>)]+)`, 'g');
    out = out.replace(pubLooseRe, (_full, filename: string) => {
      const noteId = looseAssetToNote.get(filename);
      return noteId
        ? `${targetPrefix}/documents/${noteId}/assets/${filename}`
        : `${targetPrefix}/${filename}`;
    });
  }

  // 2. Si un adjunto suelto `/uploads/{filename}` se reubicó dentro de `{noteId}/assets/`, actualizar su ruta
  for (const [filename, noteId] of looseAssetToNote.entries()) {
    const escapedFile = filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const loosePathRe = new RegExp(`((?:https?:\\/\\/[^/"'\\s<>)]+)?\\/uploads)\\/${escapedFile}(?=["'\\s<>)]|$)`, 'g');
    out = out.replace(loosePathRe, (_full, prefix: string) => `${prefix}/documents/${noteId}/assets/${filename}`);
  }

  return out;
}

function normalizeDocUrl(
  note: Note,
  r2PublicUrl: string,
): string | null {
  const current = note.docUrl;
  if (!current) return null;

  let normalized = current;
  if (r2PublicUrl && normalized.startsWith(r2PublicUrl)) {
    normalized = normalized.slice(r2PublicUrl.length);
  }
  if (normalized.startsWith('uploads/')) {
    normalized = '/' + normalized;
  }

  // Normalizar rutas legadas planas
  const legacyJson = normalized.match(/^\/uploads\/documents\/([a-zA-Z0-9_-]{1,64})_(doc|sheet|canvas)\.json$/);
  if (legacyJson) {
    return `/uploads/documents/${legacyJson[1]}/${legacyJson[2]}.json`;
  }
  const legacyPptx = normalized.match(/^\/uploads\/documents\/([a-zA-Z0-9_-]{1,64})\.pptx$/);
  if (legacyPptx) {
    return `/uploads/documents/${legacyPptx[1]}/presentation.pptx`;
  }

  return normalized;
}

async function main() {
  const { apply, deleteOld, backendBase } = parseArgs(process.argv.slice(2));
  const privateBucket = privateDocumentBucket();
  if (!privateBucket) {
    throw new Error('Configura R2_DOCUMENT_PREFIX y R2_DOCUMENT_KEY antes de ejecutar este script.');
  }

  const endpoint = process.env.R2_ENDPOINT;
  const bucketName = process.env.R2_BUCKET_NAME;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const r2PublicUrl = (process.env.R2_PUBLIC_URL || '').replace(/\/+$/, '');

  if (!endpoint || !bucketName || !accessKeyId || !secretAccessKey) {
    throw new Error('Faltan credenciales R2 (R2_ENDPOINT, R2_BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY).');
  }

  const s3 = new S3Client({
    region: 'auto',
    endpoint,
    credentials: { accessKeyId, secretAccessKey },
  });

  console.log('==============================================================');
  console.log(`Modo: ${apply ? (deleteOld ? 'APPLY + DELETE-OLD' : 'APPLY (sin borrar uploads/)') : 'DRY-RUN (solo comparación)'}`);
  console.log(`Bucket R2: ${bucketName}`);
  console.log(`Prefijo destino privado: ${privateBucket.keyPrefix}`);
  console.log(`Backend URL para referencias: ${backendBase || '(ruta relativa /uploads/...)'}`);
  console.log('==============================================================\n');

  // 1. Listar ambos prefijos en R2
  const [uploadKeys, privateRelKeys] = await Promise.all([
    listR2Prefix(s3, bucketName, 'uploads/'),
    privateBucket.list(),
  ]);
  const privateSet = new Set(privateRelKeys);

  console.log(`[1/4] Inventario R2:`);
  console.log(`  - Objetos en uploads/: ${uploadKeys.length}`);
  console.log(`  - Objetos en ${privateBucket.keyPrefix}: ${privateRelKeys.length}\n`);

  // 2. Detectar qué adjuntos sueltos `uploads/{filename}` pertenecen a una única nota
  const looseFilenames = new Set(
    uploadKeys
      .map((k) => k.match(/^uploads\/([^/]+)$/)?.[1])
      .filter((v): v is string => Boolean(v)),
  );
  const looseRefs = new Map<string, Set<string>>();

  if (looseFilenames.size > 0) {
    for (const relKey of privateRelKeys) {
      const m = relKey.match(/^([a-zA-Z0-9_-]{1,64})\/(?:(?:block|latex)-[a-f\d-]{36}|doc|sheet|canvas)\.json$/);
      if (!m) continue;
      const noteId = m[1];
      const raw = await privateBucket.read(relKey);
      if (!raw) continue;
      const text = raw.toString('utf8');
      for (const fname of looseFilenames) {
        if (text.includes(`/uploads/${fname}`)) {
          if (!looseRefs.has(fname)) looseRefs.set(fname, new Set());
          looseRefs.get(fname)!.add(noteId);
        }
      }
    }
  }

  const looseAssetToNote = new Map<string, string>();
  for (const [fname, noteIds] of looseRefs.entries()) {
    if (noteIds.size === 1) {
      looseAssetToNote.set(fname, Array.from(noteIds)[0]);
    }
  }

  // 3. Construir plan de comparación y deduplicación
  const groupedByTarget = new Map<string, Array<{ sourceKey: string; priority: number }>>();
  const plan: MigrationEntry[] = [];

  for (const sourceKey of uploadKeys) {
    const mapped = mapUploadKeyToPrivateRel(sourceKey, looseAssetToNote);
    if (!mapped.targetRelKey) {
      plan.push({
        sourceKey,
        targetRelKey: null,
        status: 'SKIP_UNRECOGNIZED',
        reason: 'Ruta no reconocida bajo uploads/',
      });
      continue;
    }
    if (!groupedByTarget.has(mapped.targetRelKey)) {
      groupedByTarget.set(mapped.targetRelKey, []);
    }
    groupedByTarget.get(mapped.targetRelKey)!.push({ sourceKey, priority: mapped.priority });
  }

  const payloadCache = new Map<string, Buffer>();

  for (const [targetRelKey, sources] of groupedByTarget.entries()) {
    sources.sort((a, b) => a.priority - b.priority);
    const primary = sources[0];
    const sourceBytes = await readR2Object(s3, bucketName, primary.sourceKey);
    const sourceHash = sha256(sourceBytes);

    if (privateSet.has(targetRelKey)) {
      const existingBytes = await privateBucket.read(targetRelKey);
      const existingHash = existingBytes ? sha256(existingBytes) : undefined;
      if (existingHash === sourceHash) {
        plan.push({
          sourceKey: primary.sourceKey,
          targetRelKey,
          status: 'SKIP_IDENTICAL',
          sourceSha256: sourceHash,
          targetSha256: existingHash,
          bytes: sourceBytes.length,
        });
      } else {
        plan.push({
          sourceKey: primary.sourceKey,
          targetRelKey,
          status: 'CONFLICT',
          reason: 'Ya existe en destino con contenido distinto (no se sobrescribe).',
          sourceSha256: sourceHash,
          targetSha256: existingHash,
          bytes: sourceBytes.length,
        });
      }
    } else {
      payloadCache.set(primary.sourceKey, sourceBytes);
      plan.push({
        sourceKey: primary.sourceKey,
        targetRelKey,
        status: 'MIGRATE',
        sourceSha256: sourceHash,
        bytes: sourceBytes.length,
        contentType: guessContentType(targetRelKey),
      });
    }

    // Marcar fuentes secundarias (ej. formato plano legado cuando ya existe la carpeta nueva)
    for (const dup of sources.slice(1)) {
      const dupBytes = await readR2Object(s3, bucketName, dup.sourceKey);
      const dupHash = sha256(dupBytes);
      plan.push({
        sourceKey: dup.sourceKey,
        targetRelKey,
        status: dupHash === sourceHash ? 'SKIP_DUPLICATE_SOURCE' : 'CONFLICT',
        reason:
          dupHash === sourceHash
            ? `Duplicado de ${primary.sourceKey}`
            : `Formato legado difiere de ${primary.sourceKey} (revisar manualmente)`,
        sourceSha256: dupHash,
        targetSha256: sourceHash,
        bytes: dupBytes.length,
      });
    }
  }

  const counts = {
    MIGRATE: plan.filter((p) => p.status === 'MIGRATE').length,
    SKIP_IDENTICAL: plan.filter((p) => p.status === 'SKIP_IDENTICAL').length,
    SKIP_DUPLICATE_SOURCE: plan.filter((p) => p.status === 'SKIP_DUPLICATE_SOURCE').length,
    CONFLICT: plan.filter((p) => p.status === 'CONFLICT').length,
    SKIP_UNRECOGNIZED: plan.filter((p) => p.status === 'SKIP_UNRECOGNIZED').length,
  };

  console.log('[2/4] Resultado de la comparación (sin duplicados):');
  console.log(`  - Para migrar a ${privateBucket.keyPrefix}: ${counts.MIGRATE}`);
  console.log(`  - Ya presentes e idénticos (omitidos): ${counts.SKIP_IDENTICAL}`);
  console.log(`  - Fuentes duplicadas en uploads/ (omitidas): ${counts.SKIP_DUPLICATE_SOURCE}`);
  console.log(`  - Conflictos (contenido distinto, no se tocan): ${counts.CONFLICT}`);
  console.log(`  - Rutas no reconocidas: ${counts.SKIP_UNRECOGNIZED}\n`);

  for (const entry of plan) {
    if (entry.status === 'MIGRATE' || entry.status === 'CONFLICT' || entry.status === 'SKIP_UNRECOGNIZED') {
      console.log(
        `  [${entry.status}] ${entry.sourceKey} -> ${entry.targetRelKey ? privateBucket.keyPrefix + entry.targetRelKey : '(ninguno)'}${entry.reason ? ` (${entry.reason})` : ''}`,
      );
    }
  }

  // 4. Copiar objetos faltantes a private/recovered-documents/ (SSE-C) si --apply
  const verifiedMigratedKeys = new Set<string>();
  if (apply) {
    console.log('\n[3/4] Migrando objetos a almacenamiento privado SSE-C...');
    for (const entry of plan) {
      if (entry.status !== 'MIGRATE' || !entry.targetRelKey) continue;
      const bytes = payloadCache.get(entry.sourceKey);
      if (!bytes) continue;
      await privateBucket.write(entry.targetRelKey, bytes, entry.contentType);
      const readback = await privateBucket.read(entry.targetRelKey);
      if (!readback || sha256(readback) !== entry.sourceSha256) {
        throw new Error(`Fallo de verificación SHA-256 tras subir ${entry.targetRelKey}`);
      }
      verifiedMigratedKeys.add(entry.sourceKey);
      privateSet.add(entry.targetRelKey);
    }
    console.log(`  - Migrados y verificados por SHA-256: ${verifiedMigratedKeys.size}`);
  } else {
    console.log('\n[3/4] DRY-RUN: omitiendo escritura en R2 (usa --apply para ejecutar).');
  }

  // 5. Actualizar referencias en PostgreSQL y dentro de los JSON en R2
  console.log('\n[4/4] Revisando referencias en PostgreSQL y en los JSON de R2...');
  const dataSource = new DataSource(postgresOptions());
  await dataSource.initialize();

  let dbUpdated = 0;
  let jsonUpdated = 0;

  try {
    const notesRepo = dataSource.getRepository(Note);
    const allNotes = await notesRepo.find();

    for (const note of allNotes) {
      const nextDocUrl = normalizeDocUrl(note, r2PublicUrl);
      if (nextDocUrl !== note.docUrl) {
        console.log(`  [DB docUrl] nota ${note._id}: ${note.docUrl} -> ${nextDocUrl}`);
        if (apply) {
          await notesRepo.update({ _id: note._id }, { docUrl: nextDocUrl });
        }
        dbUpdated++;
      }
    }

    // Reescribir referencias de imágenes/adjuntos dentro de todos los JSON privados en R2
    const allPrivateKeysNow = apply ? await privateBucket.list() : privateRelKeys;
    for (const relKey of allPrivateKeysNow) {
      if (!relKey.endsWith('.json')) continue;
      const raw = await privateBucket.read(relKey);
      if (!raw) continue;

      const isSheet = /\/sheet\.json$/.test(relKey);
      if (isSheet) {
        const decoded = await decodeSheetDocument(raw);
        const beforeStr = JSON.stringify(decoded);
        const afterStr = rewriteAssetUrlsInText(beforeStr, r2PublicUrl, backendBase, looseAssetToNote);
        if (afterStr !== beforeStr) {
          console.log(`  [R2 JSON sheet] ${privateBucket.keyPrefix}${relKey}`);
          if (apply) {
            const reencoded = await encodeSheetDocument(JSON.parse(afterStr));
            await privateBucket.write(relKey, reencoded, 'application/json');
          }
          jsonUpdated++;
        }
      } else {
        const beforeStr = raw.toString('utf8');
        const afterStr = rewriteAssetUrlsInText(beforeStr, r2PublicUrl, backendBase, looseAssetToNote);
        if (afterStr !== beforeStr) {
          // Validar que sigue siendo JSON válido antes de persistir
          JSON.parse(afterStr);
          console.log(`  [R2 JSON] ${privateBucket.keyPrefix}${relKey}`);
          if (apply) {
            await privateBucket.write(relKey, Buffer.from(afterStr, 'utf8'), 'application/json');
          }
          jsonUpdated++;
        }
      }
    }
  } finally {
    await dataSource.destroy();
  }

  console.log(`\nResumen de referencias:`);
  console.log(`  - Filas en PostgreSQL (notes.docUrl) ${apply ? 'actualizadas' : 'a actualizar'}: ${dbUpdated}`);
  console.log(`  - Archivos JSON en R2 ${apply ? 'actualizados' : 'a actualizar'}: ${jsonUpdated}`);

  // 6. Borrar antiguos objetos en uploads/ solo si --apply --delete-old y sin conflictos
  if (apply && deleteOld) {
    let deleted = 0;
    for (const entry of plan) {
      const safeToDelete =
        entry.status === 'SKIP_IDENTICAL' ||
        entry.status === 'SKIP_DUPLICATE_SOURCE' ||
        (entry.status === 'MIGRATE' && verifiedMigratedKeys.has(entry.sourceKey));
      if (!safeToDelete) continue;
      await s3.send(new DeleteObjectCommand({ Bucket: bucketName, Key: entry.sourceKey }));
      deleted++;
    }
    console.log(`\nLimpieza: eliminados ${deleted} objetos antiguos bajo uploads/ (conflictos conservados).`);
  }

  console.log('\nProceso finalizado.');
}

main().catch((err) => {
  console.error('Error en migración R2:', err);
  process.exit(1);
});
