import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotesModule } from '../notes/notes.module';
import { NoteShare } from './entities/note-share.entity';
import { NoteComment } from './entities/note-comment.entity';
import { CollaborationService } from './collaboration.service';
import {
  NoteCollaborationController,
  SharedDocumentController,
} from './collaboration.controller';

@Module({
  imports: [TypeOrmModule.forFeature([NoteShare, NoteComment]), NotesModule],
  controllers: [NoteCollaborationController, SharedDocumentController],
  providers: [CollaborationService],
  exports: [CollaborationService],
})
export class CollaborationModule {}
