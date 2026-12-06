import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { CollaborationService } from './collaboration.service';

describe('CollaborationService', () => {
  const makeState = () => {
    const shares: any[] = [];
    const comments: any[] = [];
    const sharesRepo = {
      find: jest.fn(async ({ where }: any) =>
        shares.filter(
          (s) =>
            s.noteId === where.noteId &&
            s.ownerId === where.ownerId &&
            s.isActive === where.isActive,
        ),
      ),
      findOne: jest.fn(async ({ where }: any) =>
        shares.find((s) =>
          Object.entries(where).every(([k, v]) => s[k] === v),
        ) || null,
      ),
      create: jest.fn((data: any) => ({ createdAt: new Date(), updatedAt: new Date(), ...data })),
      save: jest.fn(async (entity: any) => {
        const idx = shares.findIndex((s) => s._id === entity._id);
        if (idx >= 0) shares[idx] = entity;
        else shares.push(entity);
        return entity;
      }),
    };

    const commentsRepo = {
      find: jest.fn(async ({ where }: any) =>
        comments.filter((c) => c.noteId === where.noteId),
      ),
      findOne: jest.fn(async ({ where }: any) =>
        comments.find((c) => c._id === where._id && c.noteId === where.noteId) || null,
      ),
      create: jest.fn((data: any) => ({ createdAt: new Date(), updatedAt: new Date(), ...data })),
      save: jest.fn(async (entity: any) => {
        const idx = comments.findIndex((c) => c._id === entity._id);
        if (idx >= 0) comments[idx] = entity;
        else comments.push(entity);
        return entity;
      }),
      delete: jest.fn(async ({ _id, parentId, noteId }: any) => {
        for (let i = comments.length - 1; i >= 0; i--) {
          if (comments[i].noteId !== noteId) continue;
          if ((_id && comments[i]._id === _id) || (parentId && comments[i].parentId === parentId)) {
            comments.splice(i, 1);
          }
        }
        return { affected: 1 };
      }),
    };

    const ownedNote = {
      _id: 'note-1',
      userId: 'owner-1',
      title: 'Documento compartido',
      lead: 'Resumen',
      docType: 'block',
      tags: ['specs'],
      blocks: [],
      updatedAt: new Date(),
    };

    const notesRepository = {
      findByIdAndUser: jest.fn(async (id: string, userId: string) =>
        id === 'note-1' && userId === 'owner-1' ? ownedNote : null,
      ),
    };

    const specializedDocsService = {
      hydrateDocument: jest.fn(async (n: any) => n),
    };

    const service = new CollaborationService(
      sharesRepo as any,
      commentsRepo as any,
      notesRepository as any,
      specializedDocsService as any,
    );

    return { service, shares, comments };
  };

  it('enforces read vs comment permissions and expiration on shared links', async () => {
    const { service } = makeState();

    const readShare = await service.createShare('owner-1', 'note-1', { permission: 'read' });
    const sharedDoc = await service.getSharedDocument(readShare.token);
    expect(sharedDoc.note.title).toBe('Documento compartido');
    expect(sharedDoc.permission).toBe('read');

    await expect(
      service.addSharedComment(readShare.token, { authorName: 'Invitado', content: 'Hola' }),
    ).rejects.toThrow(ForbiddenException);

    const commentShare = await service.createShare('owner-1', 'note-1', { permission: 'comment' });
    const added = await service.addSharedComment(commentShare.token, {
      authorName: 'Revisor',
      content: 'Revisar sección 2',
    });
    expect(added.authorName).toBe('Revisor');

    const resolved = await service.updateCommentForOwner('owner-1', 'note-1', added._id, {
      resolved: true,
    });
    expect(resolved.resolved).toBe(true);

    await service.revokeShare('owner-1', 'note-1', commentShare._id);
    await expect(service.getSharedDocument(commentShare.token)).rejects.toThrow(NotFoundException);
  });

  it('blocks non-owners from accessing or modifying note shares and comments', async () => {
    const { service } = makeState();
    await expect(service.listShares('intruder', 'note-1')).rejects.toThrow(NotFoundException);
    await expect(
      service.createCommentForOwner('intruder', 'X', 'note-1', { content: 'Spam' }),
    ).rejects.toThrow(NotFoundException);
  });
});
