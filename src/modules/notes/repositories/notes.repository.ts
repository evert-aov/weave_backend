import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, QueryFailedError, Repository } from 'typeorm';
import { Note, type NoteStatus } from '../entities/note.entity';
import { newRecordId } from '../../../database/record';
import {
  needsContentFile,
  readNoteContent,
  unlinkNoteContent,
  writeNoteContent,
} from '../services/note-content-files';
import { buildSearchSnippet } from '../services/note-text-extractor';

type NotePatch = Partial<
  Pick<
    Note,
    | 'title'
    | 'lead'
    | 'space'
    | 'tags'
    | 'docType'
    | 'docUrl'
    | 'isFavorite'
    | 'status'
    | 'deletedAt'
    | 'searchText'
    | 'blocks'
    | 'docData'
  >
>;
type Change = NotePatch | ((note: Note) => NotePatch);

export interface NoteSearchParams {
  q?: string;
  space?: string;
  tag?: string;
  status?: NoteStatus;
  docType?: string;
  favorite?: boolean;
  limit?: number;
}

@Injectable()
export class NotesRepository {
  private readonly logger = new Logger(NotesRepository.name);
  constructor(
    @InjectRepository(Note) private readonly notes: Repository<Note>,
  ) {}

  findAllByUser(userId: string, space?: string, summaryOnly = false) {
    return this.notes.manager.transaction(async (manager) => {
      const query = manager
        .createQueryBuilder(Note, 'n')
        .where('n.userId = :userId', { userId })
        .andWhere('n.deletedAt IS NULL')
        .orderBy('n.isFavorite', 'DESC')
        .addOrderBy('n.updatedAt', 'DESC');
      if (space && space !== 'all') {
        // El prefijo literal mantiene %, _ y barras como caracteres del nombre.
        query.andWhere(
          "(lower(n.space) = lower(:space) OR starts_with(lower(n.space), lower(:space) || '/'))",
          { space },
        );
      }
      if (!summaryOnly) query.setLock('pessimistic_read');
      const rows = await query.getMany();
      return summaryOnly
        ? rows
        : Promise.all(rows.map((row) => this.hydrate(row)));
    });
  }

  hasNotes(userId: string) {
    return this.notes.existsBy({ userId, deletedAt: IsNull() });
  }

  findByIdAndUser(_id: string, userId: string) {
    return this.notes.manager.transaction(async (manager) => {
      const note = await manager.findOne(Note, {
        where: { _id, userId, deletedAt: IsNull() },
        lock: { mode: 'pessimistic_read' },
      });
      return note && this.hydrate(note);
    });
  }

  findByIdAndUserIncludingDeleted(_id: string, userId: string) {
    return this.notes.manager.transaction(async (manager) => {
      const note = await manager.findOne(Note, {
        where: { _id, userId },
      });
      return note && this.hydrate(note);
    });
  }

  findTrashByUser(userId: string) {
    return this.notes
      .createQueryBuilder('n')
      .where('n.userId = :userId', { userId })
      .andWhere('n.deletedAt IS NOT NULL')
      .orderBy('n.deletedAt', 'DESC')
      .getMany();
  }

  async searchByUser(userId: string, params: NoteSearchParams) {
    const query = this.notes
      .createQueryBuilder('n')
      .select([
        'n._id',
        'n.userId',
        'n.title',
        'n.lead',
        'n.space',
        'n.docType',
        'n.tags',
        'n.isFavorite',
        'n.status',
        'n.createdAt',
        'n.updatedAt',
        'n.searchText',
      ])
      .where('n.userId = :userId', { userId })
      .andWhere('n.deletedAt IS NULL');

    if (params.space && params.space !== 'all') {
      query.andWhere(
        "(lower(n.space) = lower(:space) OR starts_with(lower(n.space), lower(:space) || '/'))",
        { space: params.space },
      );
    }
    if (params.tag) {
      query.andWhere(':tag = ANY(n.tags)', { tag: params.tag });
    }
    if (params.status) {
      query.andWhere('n.status = :status', { status: params.status });
    }
    if (params.docType) {
      query.andWhere('n.docType = :docType', { docType: params.docType });
    }
    if (params.favorite === true) {
      query.andWhere('n.isFavorite = true');
    }

    const term = params.q?.trim();
    if (term) {
      const like = `%${term}%`;
      query.andWhere(
        "(to_tsvector('simple', coalesce(n.title, '') || ' ' || coalesce(n.lead, '') || ' ' || coalesce(n.searchText, '')) @@ plainto_tsquery('simple', :q) OR n.title ILIKE :like OR n.lead ILIKE :like OR n.searchText ILIKE :like)",
        { q: term, like },
      );
      query.orderBy(
        'CASE WHEN lower(n.title) LIKE lower(:like) THEN 0 ELSE 1 END',
        'ASC',
      );
      query.addOrderBy('n.updatedAt', 'DESC');
    } else {
      query.orderBy('n.updatedAt', 'DESC');
    }

    const limit = Math.min(Math.max(params.limit ?? 30, 1), 100);
    const rows = await query.take(limit).getMany();

    return rows.map((row) => ({
      _id: row._id,
      userId: row.userId,
      title: row.title,
      lead: row.lead,
      space: row.space,
      docType: row.docType,
      tags: row.tags,
      isFavorite: row.isFavorite,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      snippet: buildSearchSnippet(row.searchText || row.lead || row.title, term),
    }));
  }

  async create(data: Partial<Note>) {
    const { blocks = [], docData = null, ...metadata } = data;
    const row = this.notes.create({
      ...metadata,
      _id: data._id || newRecordId(),
      docType: data.docType || 'block',
    });
    const content = { blocks, docData };
    if (needsContentFile(row.docType, content))
      row.contentFile = await writeNoteContent(row._id, row.docType, content);
    try {
      await this.notes.insert(row);
    } catch (error) {
      // Una restricción rechazada confirma que esta versión nunca se publicó.
      if (
        row.contentFile &&
        error instanceof QueryFailedError &&
        error.driverError.code?.startsWith('23')
      )
        await this.cleanup(row._id, row.contentFile);
      throw error;
    }
    delete (row as Partial<Note>).searchText;
    return Object.assign(row, content);
  }

  async update(_id: string, userId: string, change: Change) {
    let obsolete: string | null = null;
    const saved = await this.notes.manager.transaction(async (manager) => {
      const row = await manager.findOne(Note, {
        where: { _id, userId, deletedAt: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) return null;
      await this.hydrate(row);
      const previousFile = row.contentFile;
      const patch = typeof change === 'function' ? change(row) : change;
      const { blocks, docData, ...metadata } = patch;
      if (
        blocks !== undefined ||
        docData !== undefined ||
        (patch.docType && patch.docType !== row.docType)
      ) {
        const content = {
          blocks: blocks ?? row.blocks,
          docData: docData === undefined ? row.docData : docData,
        };
        const type = patch.docType || row.docType;
        obsolete = row.contentFile;
        row.contentFile = needsContentFile(type, content)
          ? await writeNoteContent(_id, type, content)
          : null;
        Object.assign(row, content);
      }
      const staged = row.contentFile;
      Object.assign(row, metadata);
      try {
        await manager.save(row);
      } catch (error) {
        if (staged && staged !== previousFile) await this.cleanup(_id, staged);
        throw error;
      }
      return row;
    });
    if (obsolete) await this.cleanup(_id, obsolete);
    if (saved) {
      delete (saved as Partial<Note>).searchText;
    }
    return saved;
  }

  async softDelete(_id: string, userId: string) {
    const result = await this.notes
      .createQueryBuilder()
      .update(Note)
      .set({ deletedAt: new Date() })
      .where('_id = :_id AND "userId" = :userId AND "deletedAt" IS NULL', {
        _id,
        userId,
      })
      .execute();
    return result.affected === 1;
  }

  async restoreFromTrash(_id: string, userId: string) {
    const result = await this.notes
      .createQueryBuilder()
      .update(Note)
      .set({ deletedAt: null })
      .where('_id = :_id AND "userId" = :userId AND "deletedAt" IS NOT NULL', {
        _id,
        userId,
      })
      .execute();
    return result.affected === 1;
  }

  async hardDelete(_id: string, userId: string) {
    const result = await this.notes
      .createQueryBuilder()
      .delete()
      .where({ _id, userId })
      .returning(['contentFile'])
      .execute();
    const file = result.raw[0]?.contentFile;
    if (file) await this.cleanup(_id, file);
    return result.affected === 1;
  }

  async delete(_id: string, userId: string) {
    return this.hardDelete(_id, userId);
  }

  private async hydrate(note: Note) {
    if (
      !note.contentFile &&
      (note.docType === 'block' || note.docType === 'latex')
    )
      throw new Error(`Falta la referencia al contenido de ${note._id}`);
    const content = note.contentFile
      ? await readNoteContent(note._id, note.contentFile)
      : { blocks: [], docData: null };
    return Object.assign(note, content);
  }

  private async cleanup(id: string, file: string) {
    try {
      await unlinkNoteContent(id, file);
    } catch {
      this.logger.warn(`No se pudo eliminar la versión anterior de ${id}`);
    }
  }
}
