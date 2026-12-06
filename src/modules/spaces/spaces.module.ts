import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Space } from './entities/space.entity';
import { Note } from '../notes/entities/note.entity';
import { SpacesRepository } from './repositories/spaces.repository';
import { SpacesService } from './services/spaces.service';
import { SpacesController } from './controllers/spaces.controller';

/**
 * Módulo de Espacios (Directorios) de Weave.
 * Conecta las entidades de PostgreSQL, repositorio, servicio y controlador REST.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Space, Note]),
  ],
  controllers: [SpacesController],
  providers: [SpacesRepository, SpacesService],
  exports: [SpacesRepository, SpacesService],
})
export class SpacesModule {}
