import { randomBytes } from 'node:crypto';
import { CreateDateColumn, PrimaryColumn, UpdateDateColumn } from 'typeorm';

export const newRecordId = () => randomBytes(12).toString('hex');

export abstract class TimestampedRecord {
  @PrimaryColumn('text')
  _id: string;

  @CreateDateColumn({ type: 'timestamptz', precision: 3 })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz', precision: 3 })
  updatedAt: Date;
}
