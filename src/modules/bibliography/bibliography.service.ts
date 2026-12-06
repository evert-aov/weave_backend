import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { newRecordId } from '../../database/record';
import { BibliographyEntry } from './entities/bibliography-entry.entity';
import {
  CreateBibliographyDto,
  ImportBibliographyDto,
  UpdateBibliographyDto,
} from './dto/bibliography.dto';
import {
  generateCitationKey,
  parseBibtex,
  parseRis,
  serializeBibtex,
} from './bibtex-parser';

@Injectable()
export class BibliographyService {
  constructor(
    @InjectRepository(BibliographyEntry)
    private readonly repo: Repository<BibliographyEntry>,
  ) {}

  async findAll(userId: string, q?: string): Promise<BibliographyEntry[]> {
    const entries = await this.repo.find({
      where: { userId },
      order: { updatedAt: 'DESC' },
    });
    const needle = (q || '').trim().toLowerCase();
    if (!needle) return entries;
    return entries.filter((item) => {
      const hay = [
        item.title,
        item.citationKey,
        item.journal || '',
        item.publisher || '',
        item.year || '',
        item.doi || '',
        item.isbn || '',
        ...(item.authors || []),
        ...(item.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(needle);
    });
  }

  async create(userId: string, dto: CreateBibliographyDto): Promise<BibliographyEntry> {
    const authors = (dto.authors || []).map((a) => a.trim()).filter(Boolean);
    const citationKey =
      dto.citationKey?.trim() || generateCitationKey(authors, dto.year, dto.title);

    const entity = this.repo.create({
      _id: newRecordId(),
      userId,
      citationKey,
      entryType: dto.entryType || 'article',
      title: dto.title.trim(),
      authors,
      year: dto.year?.trim() || null,
      journal: dto.journal?.trim() || null,
      publisher: dto.publisher?.trim() || null,
      volume: dto.volume?.trim() || null,
      issue: dto.issue?.trim() || null,
      pages: dto.pages?.trim() || null,
      doi: dto.doi?.trim() || null,
      isbn: dto.isbn?.trim() || null,
      url: dto.url?.trim() || null,
      abstract: dto.abstract?.trim() || null,
      tags: (dto.tags || []).map((t) => t.trim()).filter(Boolean),
      notes: dto.notes?.trim() || null,
    });
    return this.repo.save(entity);
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateBibliographyDto,
  ): Promise<BibliographyEntry> {
    const existing = await this.repo.findOne({ where: { _id: id, userId } });
    if (!existing) throw new NotFoundException('Referencia bibliográfica no encontrada.');

    Object.assign(existing, {
      ...(dto.citationKey !== undefined ? { citationKey: dto.citationKey.trim() } : {}),
      ...(dto.entryType !== undefined ? { entryType: dto.entryType } : {}),
      ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
      ...(dto.authors !== undefined
        ? { authors: dto.authors.map((a) => a.trim()).filter(Boolean) }
        : {}),
      ...(dto.year !== undefined ? { year: dto.year.trim() || null } : {}),
      ...(dto.journal !== undefined ? { journal: dto.journal.trim() || null } : {}),
      ...(dto.publisher !== undefined ? { publisher: dto.publisher.trim() || null } : {}),
      ...(dto.volume !== undefined ? { volume: dto.volume.trim() || null } : {}),
      ...(dto.issue !== undefined ? { issue: dto.issue.trim() || null } : {}),
      ...(dto.pages !== undefined ? { pages: dto.pages.trim() || null } : {}),
      ...(dto.doi !== undefined ? { doi: dto.doi.trim() || null } : {}),
      ...(dto.isbn !== undefined ? { isbn: dto.isbn.trim() || null } : {}),
      ...(dto.url !== undefined ? { url: dto.url.trim() || null } : {}),
      ...(dto.abstract !== undefined ? { abstract: dto.abstract.trim() || null } : {}),
      ...(dto.tags !== undefined
        ? { tags: dto.tags.map((t) => t.trim()).filter(Boolean) }
        : {}),
      ...(dto.notes !== undefined ? { notes: dto.notes.trim() || null } : {}),
    });

    return this.repo.save(existing);
  }

  async remove(userId: string, id: string): Promise<{ deleted: boolean }> {
    const result = await this.repo.delete({ _id: id, userId });
    if (!result.affected) {
      throw new NotFoundException('Referencia bibliográfica no encontrada.');
    }
    return { deleted: true };
  }

  async lookupDoi(rawDoi: string): Promise<CreateBibliographyDto> {
    const cleanDoi = rawDoi
      .trim()
      .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
      .trim();
    if (!/^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/.test(cleanDoi)) {
      throw new BadRequestException('Formato de DOI no válido (ejemplo: 10.1038/s41586-020-2649-2).');
    }

    let response: Response;
    try {
      response = await fetch(
        `https://api.crossref.org/works/${encodeURIComponent(cleanDoi)}`,
        {
          headers: { Accept: 'application/json', 'User-Agent': 'WeaveWorkspace/1.0' },
          signal: AbortSignal.timeout(8000),
        },
      );
    } catch {
      throw new BadGatewayException('No se pudo consultar CrossRef en este momento.');
    }

    if (response.status === 404) {
      throw new NotFoundException(`DOI no encontrado en CrossRef: ${cleanDoi}`);
    }
    if (!response.ok) {
      throw new BadGatewayException(`CrossRef respondió HTTP ${response.status}.`);
    }

    const payload = (await response.json()) as {
      message?: {
        title?: string[];
        author?: Array<{ given?: string; family?: string; name?: string }>;
        issued?: { 'date-parts'?: number[][] };
        'container-title'?: string[];
        publisher?: string;
        volume?: string;
        issue?: string;
        page?: string;
        URL?: string;
        type?: string;
        abstract?: string;
      };
    };
    const msg = payload.message;
    if (!msg) throw new BadGatewayException('Respuesta inesperada de CrossRef.');

    const title = (msg.title?.[0] || cleanDoi).trim();
    const authors = (msg.author || [])
      .map((a) => [a.given, a.family].filter(Boolean).join(' ').trim() || a.name || '')
      .filter(Boolean);
    const year = msg.issued?.['date-parts']?.[0]?.[0]
      ? String(msg.issued['date-parts'][0][0])
      : undefined;
    const entryType =
      msg.type === 'book' || msg.type === 'monograph'
        ? 'book'
        : msg.type === 'proceedings-article'
          ? 'inproceedings'
          : msg.type === 'book-chapter'
            ? 'incollection'
            : 'article';

    return {
      citationKey: generateCitationKey(authors, year, title),
      entryType,
      title,
      authors,
      year,
      journal: msg['container-title']?.[0],
      publisher: msg.publisher,
      volume: msg.volume,
      issue: msg.issue,
      pages: msg.page,
      doi: cleanDoi,
      url: msg.URL || `https://doi.org/${cleanDoi}`,
      abstract: msg.abstract ? msg.abstract.replace(/<[^>]+>/g, '').trim() : undefined,
    };
  }

  async lookupIsbn(rawIsbn: string): Promise<CreateBibliographyDto> {
    const cleanIsbn = rawIsbn.replace(/[^0-9Xx]/g, '').toUpperCase();
    if (!/^(?:\d{9}[\dX]|\d{13})$/.test(cleanIsbn)) {
      throw new BadRequestException('Formato de ISBN no válido (debe tener 10 o 13 dígitos).');
    }

    let response: Response;
    try {
      response = await fetch(
        `https://openlibrary.org/api/books?bibkeys=ISBN:${cleanIsbn}&format=json&jscmd=data`,
        { signal: AbortSignal.timeout(8000) },
      );
    } catch {
      throw new BadGatewayException('No se pudo consultar OpenLibrary en este momento.');
    }

    if (!response.ok) {
      throw new BadGatewayException(`OpenLibrary respondió HTTP ${response.status}.`);
    }

    const payload = (await response.json()) as Record<
      string,
      {
        title?: string;
        authors?: Array<{ name?: string }>;
        publishers?: Array<{ name?: string }>;
        publish_date?: string;
        url?: string;
        notes?: string;
      }
    >;
    const book = payload[`ISBN:${cleanIsbn}`];
    if (!book) {
      throw new NotFoundException(`ISBN no encontrado en OpenLibrary: ${cleanIsbn}`);
    }

    const title = (book.title || `ISBN ${cleanIsbn}`).trim();
    const authors = (book.authors || []).map((a) => a.name?.trim() || '').filter(Boolean);
    const yearMatch = (book.publish_date || '').match(/\d{4}/);
    const year = yearMatch ? yearMatch[0] : undefined;

    return {
      citationKey: generateCitationKey(authors, year, title),
      entryType: 'book',
      title,
      authors,
      year,
      publisher: book.publishers?.[0]?.name,
      isbn: cleanIsbn,
      url: book.url,
      notes: typeof book.notes === 'string' ? book.notes : undefined,
    };
  }

  async importEntries(
    userId: string,
    dto: ImportBibliographyDto,
  ): Promise<{ importedCount: number; entries: BibliographyEntry[] }> {
    const parsed = dto.format === 'ris' ? parseRis(dto.content) : parseBibtex(dto.content);
    if (!parsed.length) {
      throw new BadRequestException('No se detectaron referencias válidas en el texto proporcionado.');
    }

    const saved: BibliographyEntry[] = [];
    for (const item of parsed.slice(0, 200)) {
      saved.push(await this.create(userId, item));
    }
    return { importedCount: saved.length, entries: saved };
  }

  async exportBibtex(
    userId: string,
    ids?: string[],
  ): Promise<{ bibtex: string; count: number }> {
    const all = await this.findAll(userId);
    const filtered = ids?.length
      ? all.filter((item) => ids.includes(item._id))
      : all;
    const bibtex = serializeBibtex(
      filtered.map((item) => ({
        citationKey: item.citationKey,
        entryType: item.entryType,
        title: item.title,
        authors: item.authors,
        year: item.year || undefined,
        journal: item.journal || undefined,
        publisher: item.publisher || undefined,
        volume: item.volume || undefined,
        issue: item.issue || undefined,
        pages: item.pages || undefined,
        doi: item.doi || undefined,
        isbn: item.isbn || undefined,
        url: item.url || undefined,
        abstract: item.abstract || undefined,
        tags: item.tags,
      })),
    );
    return { bibtex, count: filtered.length };
  }
}
