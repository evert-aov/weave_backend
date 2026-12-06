import { WorkspaceOwner } from './workspace-owner';
import type { DataSourceOptions } from 'typeorm';
import { User } from '../modules/auth/entities/user.entity';
import { AuthSession } from '../modules/auth/entities/auth-session.entity';
import { Note } from '../modules/notes/entities/note.entity';
import { NoteVersion } from '../modules/notes/entities/note-version.entity';
import { NoteLink } from '../modules/notes/entities/note-link.entity';
import { Space } from '../modules/spaces/entities/space.entity';
import { BibliographyEntry } from '../modules/bibliography/entities/bibliography-entry.entity';
import { NoteShare } from '../modules/collaboration/entities/note-share.entity';
import { NoteComment } from '../modules/collaboration/entities/note-comment.entity';

export function postgresOptions(
  env = process.env,
): Extract<DataSourceOptions, { type: 'postgres' }> {
  return {
    type: 'postgres',
    host: env.DB_HOST || 'localhost',
    port: Number(env.DB_PORT || 5432),
    username: env.DB_USER,
    password: env.DB_PASS,
    database: env.DB_NAME || 'weave_db',
    synchronize: env.DB_SYNCHRONIZE === 'true',
    logging: env.DB_LOGGING === 'true',
    entities: [
      WorkspaceOwner,
      User,
      Space,
      Note,
      NoteVersion,
      NoteLink,
      AuthSession,
      BibliographyEntry,
      NoteShare,
      NoteComment,
    ],
    invalidWhereValuesBehavior: { null: 'throw', undefined: 'throw' },
  };
}
