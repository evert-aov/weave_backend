import { Entity, PrimaryColumn, Column, Index, ForeignKey } from 'typeorm';
import { User } from './user.entity';

@Entity('auth_sessions')
export class AuthSession {
  @PrimaryColumn('text')
  _id: string;

  @Column('text')
  @ForeignKey(() => User)
  userId: string;

  @Column('text')
  refreshHash: string;

  @Column('timestamptz')
  @Index()
  expiresAt: Date;
}
