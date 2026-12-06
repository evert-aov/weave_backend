import { Column, Entity, ForeignKey, Index } from 'typeorm';
import { TimestampedRecord } from '../../../database/record';
import { WorkspaceOwner } from '../../../database/workspace-owner';
import { Note } from '../../notes/entities/note.entity';

export type SharePermission = 'read' | 'comment';

@Entity('note_shares')
@Index(['noteId', 'ownerId'])
export class NoteShare extends TimestampedRecord {
  @Column('text')
  @ForeignKey(() => Note, { onDelete: 'CASCADE' })
  noteId: string;

  @Column('text')
  @ForeignKey(() => WorkspaceOwner)
  ownerId: string;

  @Column('text', { unique: true })
  token: string;

  @Column('text', { default: 'read' })
  permission: SharePermission;

  @Column('boolean', { default: true })
  isActive: boolean;

  @Column({ type: 'timestamptz', precision: 3, nullable: true })
  expiresAt: Date | null;
}
