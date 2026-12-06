import { WorkspaceOwner } from '../../../database/workspace-owner';
import { Column, Entity, ForeignKey } from 'typeorm';
import { TimestampedRecord } from '../../../database/record';

@Entity('users')
@ForeignKey(() => WorkspaceOwner, ['_id'], ['_id'])
export class User extends TimestampedRecord {
  @Column('text')
  name: string;

  @Column('text', { unique: true })
  email: string;

  @Column('text', { select: false })
  password: string;

  @Column('text', { default: 'user' })
  role: string;

  @Column('text', { default: '' })
  avatar: string;
}
