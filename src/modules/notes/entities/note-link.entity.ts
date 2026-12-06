import { Column, Entity, ForeignKey, Index } from 'typeorm';
import { TimestampedRecord } from '../../../database/record';
import { WorkspaceOwner } from '../../../database/workspace-owner';
import { Note } from './note.entity';

@Entity('note_links')
@Index(['userId', 'sourceNoteId', 'targetNoteId'], { unique: true })
@Index(['userId', 'targetNoteId'])
export class NoteLink extends TimestampedRecord {
  @Column('text')
  @ForeignKey(() => WorkspaceOwner)
  userId: string;

  @Column('text')
  @ForeignKey(() => Note, { onDelete: 'CASCADE' })
  sourceNoteId: string;

  @Column('text')
  @ForeignKey(() => Note, { onDelete: 'CASCADE' })
  targetNoteId: string;
}
