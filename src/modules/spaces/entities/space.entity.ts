import { Entity, Column, Index, ForeignKey } from 'typeorm';
import { TimestampedRecord } from '../../../database/record';
import { WorkspaceOwner } from '../../../database/workspace-owner';

@Entity('spaces')
@Index(['userId', 'parentId', 'order'])
export class Space extends TimestampedRecord {
  @Column('text')
  @ForeignKey(() => WorkspaceOwner)
  userId: string;

  @Column('text')
  name: string;

  @Column('text', { nullable: true })
  @ForeignKey(() => Space, {
    deferrable: 'INITIALLY DEFERRED',
    onDelete: 'CASCADE',
  })
  parentId: string | null;

  @Column('text', { default: '' })
  path: string;

  @Column('integer', { default: 0 })
  order: number;

  @Column('text', { default: 'indigo' })
  color: string;

  @Column('text', { default: 'folder' })
  icon: string;
}
