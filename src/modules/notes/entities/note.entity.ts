import { Column, Entity, ForeignKey, Index } from 'typeorm';
import { TimestampedRecord } from '../../../database/record';
import { WorkspaceOwner } from '../../../database/workspace-owner';
import type { Block } from './block.entity';

export type NoteStatus = 'draft' | 'review' | 'final';

@Entity('notes')
@Index(['userId', 'space', 'updatedAt'])
@Index(['userId', 'deletedAt', 'updatedAt'])
@Index(['userId', 'isFavorite'])
export class Note extends TimestampedRecord {
  @Column('text')
  @ForeignKey(() => WorkspaceOwner)
  userId: string;

  @Column('text', { default: 'Untitled note' })
  title: string;

  @Column('text', { default: '' })
  lead: string;

  @Column('text', { default: 'Research' })
  space: string;

  @Column('text', { default: 'block' })
  docType: string;

  @Column('text', { nullable: true })
  docUrl: string | null;

  @Column('text', { array: true, default: '{}' })
  tags: string[];

  @Column('boolean', { default: false })
  isFavorite: boolean;

  @Column('text', { default: 'draft' })
  status: NoteStatus;

  @Column({ type: 'timestamptz', precision: 3, nullable: true })
  deletedAt: Date | null;

  @Column('text', { default: '', select: false })
  searchText?: string;

  @Column('text', { nullable: true })
  contentFile: string | null;

  // Propiedades hidratadas desde el JSON privado para el contrato HTTP.
  blocks: Block[];
  docData: any;
}
