import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Space } from '../entities/space.entity';
import { newRecordId } from '../../../database/record';

@Injectable()
export class SpacesRepository {
  constructor(
    @InjectRepository(Space) private readonly spaces: Repository<Space>,
  ) {}

  findAllByUser(userId: string) {
    return this.spaces.find({ where: { userId }, order: { createdAt: 'ASC' } });
  }

  findByIdAndUser(id: string, userId: string) {
    return this.spaces.findOneBy({ _id: id, userId });
  }

  create(data: Partial<Space>) {
    return this.spaces.save(
      this.spaces.create({ ...data, _id: newRecordId() }),
    );
  }

  async update(id: string, userId: string, data: Partial<Space>) {
    await this.spaces.update({ _id: id, userId }, data);
    return this.findByIdAndUser(id, userId);
  }

  async delete(id: string, userId: string) {
    return (await this.spaces.delete({ _id: id, userId })).affected === 1;
  }
}
