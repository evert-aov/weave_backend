import { Column, Entity, ForeignKey, Index } from 'typeorm';
import { TimestampedRecord } from '../../../database/record';
import { Note } from '../../notes/entities/note.entity';

@Entity('note_comments')
@Index(['noteId', 'createdAt'])
@Index(['parentId'])
export class NoteComment extends TimestampedRecord {
  @Column('text')
  @ForeignKey(() => Note, { onDelete: 'CASCADE' })
  noteId: string;

  @Column('text', { nullable: true })
  parentId: string | null;

  @Column('text', { nullable: true })
  anchorId: string | null;

  @Column('text', { nullable: true })
  anchorQuote: string | null;

  @Column('text', { nullable: true })
  authorUserId: string | null;

  @Column('text')
  authorName: string;

  @Column('text')
  content: string;

  @Column('boolean', { default: false })
  resolved: boolean;
}
