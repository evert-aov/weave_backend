import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { newRecordId } from '../../../database/record';
import { NoteLink } from '../entities/note-link.entity';
import { Note } from '../entities/note.entity';

export interface KnowledgeGraphNode {
  id: string;
  title: string;
  space: string;
  docType: string;
  isFavorite: boolean;
  status: string;
  degree: number;
}

export interface KnowledgeGraphEdge {
  source: string;
  target: string;
}

@Injectable()
export class NoteLinksService {
  private readonly logger = new Logger(NoteLinksService.name);

  constructor(
    @InjectRepository(NoteLink)
    private readonly linksRepo: Repository<NoteLink>,
    @InjectRepository(Note)
    private readonly notesRepo: Repository<Note>,
  ) {}

  async syncLinks(
    userId: string,
    sourceNoteId: string,
    rawTargetIds: string[],
  ): Promise<void> {
    try {
      const candidateIds = Array.from(
        new Set(rawTargetIds.filter((id) => Boolean(id) && id !== sourceNoteId)),
      );

      let validTargets: string[] = [];
      if (candidateIds.length > 0) {
        const rows = await this.notesRepo.find({
          select: { _id: true },
          where: {
            userId,
            _id: In(candidateIds),
            deletedAt: IsNull(),
          },
        });
        validTargets = rows.map((r) => r._id);
      }

      const existing = await this.linksRepo.find({
        where: { userId, sourceNoteId },
      });

      const validSet = new Set(validTargets);
      const existingSet = new Set(existing.map((e) => e.targetNoteId));

      const toRemove = existing
        .filter((e) => !validSet.has(e.targetNoteId))
        .map((e) => e._id);
      if (toRemove.length > 0) {
        await this.linksRepo.delete({ _id: In(toRemove), userId });
      }

      const toInsert = validTargets
        .filter((targetId) => !existingSet.has(targetId))
        .map((targetNoteId) =>
          this.linksRepo.create({
            _id: newRecordId(),
            userId,
            sourceNoteId,
            targetNoteId,
          }),
        );
      if (toInsert.length > 0) {
        await this.linksRepo.insert(toInsert);
      }
    } catch (err) {
      this.logger.warn(`No se pudieron sincronizar enlaces de ${sourceNoteId}: ${err}`);
    }
  }

  async getBacklinks(userId: string, targetNoteId: string) {
    const links = await this.linksRepo.find({
      where: { userId, targetNoteId },
    });
    if (links.length === 0) return [];

    const sourceIds = Array.from(new Set(links.map((l) => l.sourceNoteId)));
    const notes = await this.notesRepo.find({
      select: {
        _id: true,
        title: true,
        space: true,
        docType: true,
        isFavorite: true,
        status: true,
        updatedAt: true,
      },
      where: {
        userId,
        _id: In(sourceIds),
        deletedAt: IsNull(),
      },
      order: { updatedAt: 'DESC' },
    });
    return notes;
  }

  async getGraph(
    userId: string,
    space?: string,
  ): Promise<{ nodes: KnowledgeGraphNode[]; edges: KnowledgeGraphEdge[] }> {
    const query = this.notesRepo
      .createQueryBuilder('n')
      .select([
        'n._id',
        'n.title',
        'n.space',
        'n.docType',
        'n.isFavorite',
        'n.status',
      ])
      .where('n.userId = :userId', { userId })
      .andWhere('n.deletedAt IS NULL');

    if (space && space !== 'all') {
      query.andWhere(
        "(lower(n.space) = lower(:space) OR starts_with(lower(n.space), lower(:space) || '/'))",
        { space },
      );
    }

    const notes = await query.getMany();
    if (notes.length === 0) return { nodes: [], edges: [] };

    const noteIds = new Set(notes.map((n) => n._id));
    const links = await this.linksRepo.find({
      where: { userId },
    });

    const edges: KnowledgeGraphEdge[] = [];
    const degreeMap = new Map<string, number>();

    for (const link of links) {
      if (noteIds.has(link.sourceNoteId) && noteIds.has(link.targetNoteId)) {
        edges.push({ source: link.sourceNoteId, target: link.targetNoteId });
        degreeMap.set(link.sourceNoteId, (degreeMap.get(link.sourceNoteId) ?? 0) + 1);
        degreeMap.set(link.targetNoteId, (degreeMap.get(link.targetNoteId) ?? 0) + 1);
      }
    }

    const nodes: KnowledgeGraphNode[] = notes.map((n) => ({
      id: n._id,
      title: n.title || 'Untitled',
      space: n.space || 'Research',
      docType: n.docType || 'block',
      isFavorite: Boolean(n.isFavorite),
      status: n.status || 'draft',
      degree: degreeMap.get(n._id) ?? 0,
    }));

    return { nodes, edges };
  }
}
