import { Repository } from 'typeorm';
import { NoteLinksService } from './note-links.service';
import { NoteLink } from '../entities/note-link.entity';
import { Note } from '../entities/note.entity';

describe('NoteLinksService', () => {
  const userId = 'user-1';
  const noteA = '111111111111111111111111';
  const noteB = '222222222222222222222222';
  const noteC = '333333333333333333333333';

  let links: NoteLink[];
  let notes: Note[];
  let linksRepo: Partial<Repository<NoteLink>>;
  let notesRepo: Partial<Repository<Note>>;
  let service: NoteLinksService;

  beforeEach(() => {
    links = [];
    notes = [
      Object.assign(new Note(), { _id: noteA, userId, title: 'Nota A', space: 'Research', docType: 'block', isFavorite: false, status: 'draft', deletedAt: null }),
      Object.assign(new Note(), { _id: noteB, userId, title: 'Nota B', space: 'Research', docType: 'sheet', isFavorite: true, status: 'final', deletedAt: null }),
    ];

    linksRepo = {
      create: jest.fn((data) => Object.assign(new NoteLink(), data)),
      find: jest.fn(async (opts: any) => {
        const w = opts?.where ?? {};
        return links.filter(
          (l) =>
            l.userId === w.userId &&
            (!w.sourceNoteId || l.sourceNoteId === w.sourceNoteId) &&
            (!w.targetNoteId || l.targetNoteId === w.targetNoteId),
        );
      }),
      insert: jest.fn(async (items: NoteLink[]) => {
        links.push(...items);
        return { identifiers: [], generatedMaps: [], raw: [] } as any;
      }),
      delete: jest.fn(async (criteria: any) => {
        const ids: string[] = criteria._id?._value ?? [];
        links = links.filter((l) => !ids.includes(l._id));
        return { affected: ids.length, raw: [] } as any;
      }),
    };

    notesRepo = {
      find: jest.fn(async (opts: any) => {
        const w = opts?.where ?? {};
        const ids: string[] = w._id?._value ?? [];
        return notes.filter((n) => n.userId === w.userId && ids.includes(n._id) && !n.deletedAt);
      }),
      createQueryBuilder: jest.fn(() => {
        const qb: any = {
          select: () => qb,
          where: () => qb,
          andWhere: () => qb,
          getMany: async () => notes.filter((n) => !n.deletedAt),
        };
        return qb;
      }),
    };

    service = new NoteLinksService(
      linksRepo as Repository<NoteLink>,
      notesRepo as Repository<Note>,
    );
  });

  it('syncs outgoing links ignoring self-links and non-owned IDs, and returns backlinks and graph', async () => {
    await service.syncLinks(userId, noteA, [noteA, noteB, noteC]);
    expect(links).toHaveLength(1);
    expect(links[0].targetNoteId).toBe(noteB);

    const backlinks = await service.getBacklinks(userId, noteB);
    expect(backlinks).toHaveLength(1);
    expect(backlinks[0]._id).toBe(noteA);

    const graph = await service.getGraph(userId);
    expect(graph.nodes).toHaveLength(2);
    expect(graph.edges).toEqual([{ source: noteA, target: noteB }]);
  });
});
