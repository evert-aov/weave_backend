import { WorkspaceOwner } from '../../../database/workspace-owner';
import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { User } from '../entities/user.entity';
import { newRecordId } from '../../../database/record';

@Injectable()
export class UsersRepository {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  findByEmail(email: string) {
    return this.users
      .createQueryBuilder('u')
      .addSelect('u.password')
      .where('u.email = :email', { email: email.trim().toLowerCase() })
      .getOne();
  }

  findById(id: string) {
    return this.users.findOneBy({ _id: id });
  }

  findAllSummary() {
    return this.users.find({
      order: { createdAt: 'DESC' },
      select: {
        _id: true,
        name: true,
        email: true,
        role: true,
        avatar: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async updateRole(id: string, role: 'user' | 'admin') {
    await this.users.update({ _id: id }, { role });
    return this.findById(id);
  }

  async create(data: Pick<User, 'name' | 'email' | 'password' | 'avatar'>) {
    const user = this.users.create({
      ...data,
      _id: newRecordId(),
      name: data.name.trim(),
      email: data.email.trim().toLowerCase(),
    });
    try {
      await this.users.manager.transaction(async (manager) => {
        await manager.insert(WorkspaceOwner, { _id: user._id });
        await manager.insert(User, user);
      });
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        error.driverError.code === '23505'
      )
        throw new BadRequestException('Email is already registered');
      throw error;
    }
    return user;
  }
}
