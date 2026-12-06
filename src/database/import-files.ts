import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { documentsDirectory } from '../modules/notes/services/note-content-files';
import { decodeSheetDocument } from '../modules/notes/services/sheet-storage-codec';

async function readIfPresent(file: string) {
  try {
    return await fs.readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export class ImportFiles {
  readonly counts = { r2: 0, local: 0 };
  private readonly bucket = process.env.R2_BUCKET_NAME;
  private readonly client = new S3Client({
    endpoint: process.env.R2_ENDPOINT,
    region: 'auto',
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
    },
  });

  close() {
    this.client.destroy();
  }

  async copy(id: string, type: string, docUrl: string, verify: boolean) {
    if (
      !/^[0-9a-f]{24}$/.test(id) ||
      !['doc', 'sheet', 'canvas', 'slide'].includes(type)
    )
      throw new Error(`Tipo de archivo o id inesperado: ${id}`);
    const filename = type === 'slide' ? 'presentation.pptx' : type + '.json';
    const flat = type === 'slide' ? id + '.pptx' : id + '_' + filename;
    const keys = [
      `uploads/documents/${id}/${filename}`,
      `uploads/documents/${flat}`,
    ];
    const declared = new URL(docUrl, 'https://weave.invalid').pathname.replace(
      /^\//,
      '',
    );
    if (!keys.includes(declared))
      throw new Error(
        `Referencia externa desconocida en ${id}: revisar el origen`,
      );

    let bytes: Buffer | null = null;
    if (
      !this.bucket ||
      !process.env.R2_ENDPOINT ||
      !process.env.R2_ACCESS_KEY_ID ||
      !process.env.R2_SECRET_ACCESS_KEY
    )
      throw new Error(
        'Se requiere la configuración de R2 para comprobar los archivos de la nube',
      );
    for (const key of keys) {
      try {
        const response = await this.client.send(
          new GetObjectCommand({ Bucket: this.bucket, Key: key }),
        );
        if (!response.Body) throw new Error(`Objeto vacío: ${key}`);
        bytes = Buffer.from(await response.Body.transformToByteArray());
        this.counts.r2++;
        break;
      } catch (error) {
        if (
          (error as { $metadata?: { httpStatusCode?: number } }).$metadata
            ?.httpStatusCode !== 404
        )
          throw error;
      }
    }
    if (!bytes) {
      for (const key of keys) {
        bytes = await readIfPresent(key);
        if (bytes) {
          this.counts.local++;
          break;
        }
      }
    }
    if (!bytes) throw new Error(`Documento referenciado sin archivo: ${id}`);
    if (type === 'sheet') await decodeSheetDocument(bytes);
    else if (type !== 'slide') JSON.parse(bytes.toString('utf8'));

    const target = path.join(documentsDirectory(), id, filename);
    if (!verify && !(await readIfPresent(target))) {
      await fs.mkdir(path.dirname(target), { recursive: true });
      const temp = target + '.' + randomUUID() + '.tmp';
      try {
        await fs.writeFile(temp, bytes, { mode: 0o600, flag: 'wx' });
        await fs.link(temp, target); // Nunca reemplazar un archivo existente.
      } finally {
        await fs.rm(temp, { force: true });
      }
    }
    if (!(await readIfPresent(target))?.equals(bytes))
      throw new Error(`El archivo de destino difiere del origen: ${id}`);
  }
}
