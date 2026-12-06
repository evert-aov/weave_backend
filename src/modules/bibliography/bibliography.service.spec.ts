import { BadRequestException } from '@nestjs/common';
import { BibliographyService } from './bibliography.service';

describe('BibliographyService', () => {
  const createRepoMock = () => {
    const items: any[] = [];
    return {
      items,
      find: jest.fn(async ({ where }: any) =>
        items.filter((i) => i.userId === where.userId),
      ),
      findOne: jest.fn(async ({ where }: any) =>
        items.find((i) => i._id === where._id && i.userId === where.userId) || null,
      ),
      create: jest.fn((data: any) => ({
        createdAt: new Date(),
        updatedAt: new Date(),
        ...data,
      })),
      save: jest.fn(async (entity: any) => {
        const idx = items.findIndex((i) => i._id === entity._id);
        if (idx >= 0) items[idx] = entity;
        else items.unshift(entity);
        return entity;
      }),
      delete: jest.fn(async ({ _id, userId }: any) => {
        const before = items.length;
        const remaining = items.filter((i) => !(i._id === _id && i.userId === userId));
        items.splice(0, items.length, ...remaining);
        return { affected: before - remaining.length };
      }),
    };
  };

  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('isolates CRUD and BibTeX import/export per user', async () => {
    const repo = createRepoMock();
    const service = new BibliographyService(repo as any);

    const imported = await service.importEntries('user-a', {
      format: 'bibtex',
      content: '@article{doe2025test, title={Weave Test}, author={Jane Doe}, year={2025}}',
    });
    expect(imported.importedCount).toBe(1);
    expect(await service.findAll('user-b')).toEqual([]);

    const exported = await service.exportBibtex('user-a');
    expect(exported.count).toBe(1);
    expect(exported.bibtex).toContain('@article{doe2025test,');
  });

  it('resolves CrossRef DOI and OpenLibrary ISBN via mocked fetch', async () => {
    const service = new BibliographyService(createRepoMock() as any);

    fetchSpy.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        message: {
          title: ['Nature Paper'],
          author: [{ given: 'Marie', family: 'Curie' }],
          issued: { 'date-parts': [[1911]] },
          'container-title': ['Nature'],
          type: 'journal-article',
        },
      }),
    } as Response);

    const doiResult = await service.lookupDoi('https://doi.org/10.1038/test-123');
    expect(doiResult.title).toBe('Nature Paper');
    expect(doiResult.authors).toEqual(['Marie Curie']);
    expect(doiResult.doi).toBe('10.1038/test-123');

    fetchSpy.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        'ISBN:9780131103627': {
          title: 'The C Programming Language',
          authors: [{ name: 'Brian Kernighan' }, { name: 'Dennis Ritchie' }],
          publishers: [{ name: 'Prentice Hall' }],
          publish_date: '1988',
        },
      }),
    } as Response);

    const isbnResult = await service.lookupIsbn('978-0-13-110362-7');
    expect(isbnResult.entryType).toBe('book');
    expect(isbnResult.isbn).toBe('9780131103627');
    expect(isbnResult.year).toBe('1988');

    await expect(service.lookupIsbn('invalid')).rejects.toThrow(BadRequestException);
  });
});
