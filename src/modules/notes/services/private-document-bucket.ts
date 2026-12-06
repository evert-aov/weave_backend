import { createHash } from 'node:crypto';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

class PrivateDocumentBucket {
  private readonly encryption;

  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
    private readonly prefix: string,
    key: string,
  ) {
    const bytes = Buffer.from(key, 'base64');
    if (bytes.length !== 32 || bytes.toString('base64') !== key)
      throw new Error(
        'R2_DOCUMENT_KEY debe contener la clave SSE-C original de 32 bytes en base64',
      );
    this.encryption = {
      SSECustomerAlgorithm: 'AES256',
      SSECustomerKey: key,
      SSECustomerKeyMD5: createHash('md5').update(bytes).digest('base64'),
    };
  }

  async read(file: string, legacyKeys: string[] = []) {
    for (const key of [this.prefix + file, ...legacyKeys]) {
      try {
        const response = await this.client.send(
          new GetObjectCommand({
            Bucket: this.bucket,
            Key: key,
            ...(key === this.prefix + file ? this.encryption : {}),
          }),
        );
        if (!response.Body)
          throw new Error('Respuesta vacía al leer el documento de R2');
        return Buffer.from(await response.Body.transformToByteArray());
      } catch (error) {
        if (!(error instanceof Error && error.name === 'NoSuchKey'))
          throw error;
      }
    }
    return null;
  }

  async write(file: string, body: Buffer, contentType = 'application/json') {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.prefix + file,
        Body: body,
        ContentType: contentType,
        CacheControl: 'private, no-store',
        ...this.encryption,
      }),
    );
  }

  async remove(file: string) {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: this.prefix + file }),
    );
  }

  get keyPrefix(): string {
    return this.prefix;
  }

  async list(subPrefix = ''): Promise<string[]> {
    const Prefix = this.prefix + subPrefix;
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix,
          ContinuationToken: token,
        }),
      );
      for (const obj of page.Contents || []) {
        if (obj.Key) keys.push(obj.Key.slice(this.prefix.length));
      }
      token = page.NextContinuationToken;
    } while (token);
    return keys;
  }

  async removeDirectory(directory: string) {
    const Prefix = this.prefix + directory + '/';
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix,
          ContinuationToken: token,
        }),
      );
      const objects = (page.Contents || []).flatMap((o) =>
        o.Key ? [{ Key: o.Key }] : [],
      );
      if (objects.length) {
        const result = await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            Delete: { Objects: objects, Quiet: true },
          }),
        );
        if (result.Errors?.length)
          throw new Error('R2 no pudo borrar todos los archivos de la nota');
      }
      token = page.NextContinuationToken;
    } while (token);
  }
}

let configured: PrivateDocumentBucket | undefined;

export function privateDocumentBucket(): PrivateDocumentBucket | undefined {
  const {
    R2_DOCUMENT_KEY: key,
    R2_DOCUMENT_PREFIX,
    R2_ENDPOINT: endpoint,
    R2_BUCKET_NAME: bucket,
    R2_ACCESS_KEY_ID: accessKeyId,
    R2_SECRET_ACCESS_KEY: secretAccessKey,
  } = process.env;
  if (!key && !R2_DOCUMENT_PREFIX) return undefined;
  if (configured) return configured;
  if (!key || !bucket || !endpoint || !accessKeyId || !secretAccessKey)
    throw new Error(
      'Falta la configuración de R2 para los documentos privados',
    );
  if (new URL(endpoint).protocol !== 'https:')
    throw new Error('R2_ENDPOINT requiere HTTPS para SSE-C');
  const prefix = (R2_DOCUMENT_PREFIX || 'private/recovered-documents').replace(
    /\/+$/,
    '',
  );
  if (!/^[\w-]+(?:\/[\w-]+)*$/.test(prefix))
    throw new Error('R2_DOCUMENT_PREFIX inválido');
  const client = new S3Client({
    region: 'auto',
    endpoint,
    credentials: { accessKeyId, secretAccessKey },
  });
  configured = new PrivateDocumentBucket(client, bucket, prefix + '/', key);
  return configured;
}
