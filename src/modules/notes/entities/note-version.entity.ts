import { Column, Entity, ForeignKey, Index } from 'typeorm';
import { TimestampedRecord } from '../../../database/record';
import { WorkspaceOwner } from '../../../database/workspace-owner';
import { Note } from './note.entity';

export type NoteVersionSource = 'auto' | 'manual' | 'restore';

@Entity('note_versions')
@Index(['userId', 'noteId', 'createdAt'])
export class NoteVersion extends TimestampedRecord {
  @Column('text')
  @ForeignKey(() => Note, { onDelete: 'CASCADE' })
  noteId: string;

  @Column('text')
  @ForeignKey(() => WorkspaceOwner)
  userId: string;

  @Column('text', { default: '' })
  label: string;

  @Column('text', { default: 'auto' })
  source: NoteVersionSource;

  @Column('text', { default: '' })
  title: string;

  @Column('text', { default: 'block' })
  docType: string;

  @Column('text')
  snapshotFile: string;

  @Column('integer', { default: 0 })
  sizeBytes: number;

  @Column('text', { default: '' })
  excerpt: string;
}
