import { Column, Entity, ForeignKey, Index } from 'typeorm';
import { TimestampedRecord } from '../../../database/record';
import { WorkspaceOwner } from '../../../database/workspace-owner';

@Entity('bibliography_entries')
@Index(['userId', 'updatedAt'])
@Index(['userId', 'citationKey'])
export class BibliographyEntry extends TimestampedRecord {
  @Column('text')
  @ForeignKey(() => WorkspaceOwner)
  userId: string;

  @Column('text')
  citationKey: string;

  @Column('text', { default: 'article' })
  entryType: string;

  @Column('text')
  title: string;

  @Column('jsonb', { default: [] })
  authors: string[];

  @Column('text', { nullable: true })
  year: string | null;

  @Column('text', { nullable: true })
  journal: string | null;

  @Column('text', { nullable: true })
  publisher: string | null;

  @Column('text', { nullable: true })
  volume: string | null;

  @Column('text', { nullable: true })
  issue: string | null;

  @Column('text', { nullable: true })
  pages: string | null;

  @Column('text', { nullable: true })
  doi: string | null;

  @Column('text', { nullable: true })
  isbn: string | null;

  @Column('text', { nullable: true })
  url: string | null;

  @Column('text', { nullable: true })
  abstract: string | null;

  @Column('jsonb', { default: [] })
  tags: string[];

  @Column('text', { nullable: true })
  notes: string | null;
}
