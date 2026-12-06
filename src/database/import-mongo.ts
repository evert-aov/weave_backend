import 'reflect-metadata';
import { WorkspaceOwner } from './workspace-owner';
import { MongoClient, ObjectId, type Document } from 'mongodb';
import { DataSource, type EntityManager } from 'typeorm';
import { isDeepStrictEqual } from 'node:util';
import * as path from 'node:path';
import { postgresOptions } from './options';
import { User } from '../modules/auth/entities/user.entity';
import { Space } from '../modules/spaces/entities/space.entity';
import { AuthSession } from '../modules/auth/entities/auth-session.entity';
import { Note } from '../modules/notes/entities/note.entity';
import {
  documentsDirectory,
  needsContentFile,
  readNoteContent,
  writeNoteContent,
} from '../modules/notes/services/note-content-files';
import { ImportFiles } from './import-files';

const collections = {
  users: User,
  spaces: Space,
  notes: Note,
  authsessions: AuthSession,
} as const;
type Collection = keyof typeof collections;
const aiCollections = [
  'ai_chat_threads',
  'ai_chat_conversations',
  'ai_chat_messages',
];

const legacyDefaults: Record<Collection, Record<string, unknown>> = {
  users: { role: 'user', avatar: '' },
  spaces: {
    path: '',
    order: 0,
    parentId: null,
    color: 'indigo',
    icon: 'folder',
  },
  notes: {
    title: 'Untitled note',
    lead: '',
    space: 'Research',
    docType: 'block',
    tags: [],
    docUrl: null,
    isFavorite: false,
    status: 'draft',
    deletedAt: null,
    searchText: '',
  },
  authsessions: {},
};

function equal(actual: unknown, expected: unknown, context: string) {
  if (!isDeepStrictEqual(actual, expected))
    throw new Error(`Diferencia al verificar ${context}`);
}

async function importRecord(
  manager: EntityManager,
  name: Collection,
  doc: Document,
  files: ImportFiles,
  verify: boolean,
) {
  const repo = manager.getRepository(collections[name]);
  const id = String(doc._id);
  const columns = repo.metadata.columns.map((c) => c.propertyName);
  const permitted = new Set([
    ...columns.filter((k) => k !== 'contentFile'),
    '__v',
  ]);
  if (name === 'notes') {
    permitted.add('blocks');
    permitted.add('docData');
  }
  const extra = Object.keys(doc).filter((k) => !permitted.has(k));
  if (extra.length)
    throw new Error(
      `Campos sin correspondencia en ${name}/${id}: ${extra.join(', ')}`,
    );

  const defaults = legacyDefaults[name];
  const expected: Record<string, any> = {};
  for (const key of columns.filter((k) => k !== 'contentFile')) {
    const value = Object.hasOwn(doc, key) ? doc[key] : defaults[key];
    if (value === undefined) throw new Error(`Falta ${name}/${id}.${key}`);
    expected[key] = value instanceof ObjectId ? value.toHexString() : value;
  }
  // Incluye el hash de contraseña (select:false) en la comparación, nunca en los logs.
  const load = () =>
    repo
      .createQueryBuilder('r')
      .select(columns.map((c) => 'r.' + c))
      .where('r._id = :id', { id })
      .getOne();
  const existing = await load();
  if (verify && !existing) throw new Error(`Falta la fila ${name}/${id}`);

  if (name === 'notes') {
    const type = expected.docType;
    const content = { blocks: doc.blocks ?? [], docData: doc.docData ?? null };
    const required = needsContentFile(type, content);
    let file = (existing as Note | null)?.contentFile ?? null;
    if (!existing && required) file = await writeNoteContent(id, type, content);
    equal(Boolean(file), required, `referencia de contenido ${id}`);
    if (file) equal(await readNoteContent(id, file), content, `JSON ${id}`);
    expected.contentFile = file;
    if (!['block', 'latex'].includes(type)) {
      if (expected.docUrl)
        await files.copy(id, type, expected.docUrl, verify || !!existing);
      else if (!content.docData && type !== 'slide')
        throw new Error(`Falta el contenido especializado de ${id}`);
    }
  }
  if (!existing) await repo.insert(expected);
  const actual = existing ?? (await load());
  for (const key of columns)
    equal(Reflect.get(actual!, key), expected[key], `${name}/${id}.${key}`);
}

async function run() {
  const verify = process.argv.includes('--verify');
  const uri = process.env.MIGRATION_MONGO_URI;
  if (!uri) throw new Error('Falta MIGRATION_MONGO_URI (origen Atlas)');
  if (documentsDirectory() === path.resolve('uploads/documents'))
    throw new Error(
      'DOCUMENT_STORAGE_DIR debe ser distinto del directorio de origen uploads/documents',
    );

  const mongo = new MongoClient(uri, {
    family: 4,
    serverSelectionTimeoutMS: 15000,
  });
  const sql = new DataSource({
    ...postgresOptions(),
    synchronize: false,
    logging: false,
  });
  const files = new ImportFiles();
  try {
    await mongo.connect();
    const db = mongo.db();
    const names = (
      await db.listCollections({}, { nameOnly: true }).toArray()
    ).map((c) => c.name);
    if (!names.includes('users') || !names.includes('notes'))
      throw new Error('La base de origen carece de users/notes');
    const unknown = names.filter(
      (n) => !Object.hasOwn(collections, n) && !aiCollections.includes(n),
    );
    if (unknown.length)
      throw new Error('Colecciones sin clasificar: ' + unknown.join(', '));
    await sql.initialize();
    if (!verify) {
      const tables = await sql.query(
        'SELECT tablename FROM pg_tables WHERE schemaname = current_schema()',
      );
      const known = new Set(sql.entityMetadatas.map((m) => m.tableName));
      let empty = true;
      for (const { tablename } of tables) {
        if (
          !known.has(tablename) ||
          (await sql.query(`SELECT 1 FROM "${tablename}" LIMIT 1`)).length
        ) {
          empty = false;
          break;
        }
      }
      if (empty) await sql.synchronize();
    }
    const counts: Record<string, number> = {};
    await mongo.withSession({ snapshot: true }, async (session) => {
      await sql.transaction('REPEATABLE READ', async (manager) => {
        await manager.query('SELECT pg_advisory_xact_lock(94552418)');
        const owners = new Set<string>();
        for (const name of Object.keys(collections) as Collection[]) {
          counts[name] = 0;
          for await (const doc of db.collection(name).find({}, { session })) {
            const owner = String(name === 'users' ? doc._id : doc.userId);
            if (!owners.has(owner)) {
              owners.add(owner);
              if (!verify)
                await manager
                  .createQueryBuilder()
                  .insert()
                  .into(WorkspaceOwner)
                  .values({ _id: owner })
                  .orIgnore()
                  .execute();
              if (!(await manager.existsBy(WorkspaceOwner, { _id: owner })))
                throw new Error('Falta un identificador de propietario');
            }
            await importRecord(manager, name, doc, files, verify);
            counts[name]++;
          }
          equal(
            await manager.count(collections[name]),
            counts[name],
            `total de ${name}`,
          );
        }
        equal(
          await manager.count(WorkspaceOwner),
          owners.size,
          'total de propietarios',
        );
      });
    });
    console.log(
      verify ? 'Verificación completada' : 'Importación confirmada',
      counts,
      files.counts,
    );
  } finally {
    files.close();
    await mongo.close();
    if (sql.isInitialized) await sql.destroy();
  }
}

run().catch((error) => {
  // QueryFailedError puede adjuntar parámetros con hashes u otros datos privados.
  console.error(
    error.name,
    error.message.replace(/mongodb(?:\+srv)?:\/\/\S+/gi, '[URI]'),
  );
  process.exitCode = 1;
});
