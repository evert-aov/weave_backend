import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CollaborationService } from './collaboration.service';
import {
  CreateCommentDto,
  CreateNoteShareDto,
  CreateSharedCommentDto,
  UpdateCommentDto,
} from './dto/collaboration.dto';

@ApiTags('Collaboration')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('api/notes')
export class NoteCollaborationController {
  constructor(private readonly collaboration: CollaborationService) {}

  @Get(':noteId/shares')
  listShares(@CurrentUser('id') userId: string, @Param('noteId') noteId: string) {
    return this.collaboration.listShares(userId, noteId);
  }

  @Post(':noteId/shares')
  createShare(
    @CurrentUser('id') userId: string,
    @Param('noteId') noteId: string,
    @Body() dto: CreateNoteShareDto,
  ) {
    return this.collaboration.createShare(userId, noteId, dto);
  }

  @Delete(':noteId/shares/:shareId')
  revokeShare(
    @CurrentUser('id') userId: string,
    @Param('noteId') noteId: string,
    @Param('shareId') shareId: string,
  ) {
    return this.collaboration.revokeShare(userId, noteId, shareId);
  }

  @Get(':noteId/comments')
  listComments(@CurrentUser('id') userId: string, @Param('noteId') noteId: string) {
    return this.collaboration.listCommentsForOwner(userId, noteId);
  }

  @Post(':noteId/comments')
  createComment(
    @CurrentUser() user: { id: string; name?: string; email?: string },
    @Param('noteId') noteId: string,
    @Body() dto: CreateCommentDto,
  ) {
    const authorName = user?.name || user?.email || 'Propietario';
    return this.collaboration.createCommentForOwner(user.id, authorName, noteId, dto);
  }

  @Patch(':noteId/comments/:commentId')
  updateComment(
    @CurrentUser('id') userId: string,
    @Param('noteId') noteId: string,
    @Param('commentId') commentId: string,
    @Body() dto: UpdateCommentDto,
  ) {
    return this.collaboration.updateCommentForOwner(userId, noteId, commentId, dto);
  }

  @Delete(':noteId/comments/:commentId')
  deleteComment(
    @CurrentUser('id') userId: string,
    @Param('noteId') noteId: string,
    @Param('commentId') commentId: string,
  ) {
    return this.collaboration.deleteCommentForOwner(userId, noteId, commentId);
  }
}

@ApiTags('Shared')
@Controller('api/shared')
export class SharedDocumentController {
  constructor(private readonly collaboration: CollaborationService) {}

  @Get(':token')
  getSharedDocument(@Param('token') token: string) {
    return this.collaboration.getSharedDocument(token);
  }

  @Post(':token/comments')
  addSharedComment(
    @Param('token') token: string,
    @Body() dto: CreateSharedCommentDto,
  ) {
    return this.collaboration.addSharedComment(token, dto);
  }
}
