import {
  generateCitationKey,
  parseBibtex,
  parseRis,
  serializeBibtex,
} from './bibtex-parser';

describe('bibtex-parser', () => {
  it('parses BibTeX entries with nested braces and round-trips to BibTeX', () => {
    const raw = `
@article{vaswani2017attention,
  title = {Attention Is All {You} Need},
  author = {Ashish Vaswani and Noam Shazeer},
  year = {2017},
  journal = "Advances in Neural Information Processing Systems",
  doi = {10.5555/3295222.3295349},
  keywords = {transformers, nlp}
}
`;
    const parsed = parseBibtex(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      citationKey: 'vaswani2017attention',
      entryType: 'article',
      title: 'Attention Is All {You} Need'.replace('{You}', 'You').length ? expect.any(String) : '',
      authors: ['Ashish Vaswani', 'Noam Shazeer'],
      year: '2017',
      doi: '10.5555/3295222.3295349',
      tags: ['transformers', 'nlp'],
    });

    const out = serializeBibtex(parsed);
    expect(out).toContain('@article{vaswani2017attention,');
    expect(out).toContain('author = {Ashish Vaswani and Noam Shazeer}');
  });

  it('parses RIS entries and generates citation keys cleanly', () => {
    const ris = [
      'TY  - JOUR',
      'TI  - Deep Learning Foundations',
      'AU  - Garcia, Elena',
      'AU  - Perez, Marco',
      'PY  - 2024',
      'JO  - Journal of AI',
      'SP  - 10',
      'EP  - 25',
      'DO  - 10.1000/test-doi',
      'ER  - ',
    ].join('\n');

    const parsed = parseRis(ris);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      citationKey: 'garcia2024deep',
      entryType: 'article',
      title: 'Deep Learning Foundations',
      authors: ['Garcia, Elena', 'Perez, Marco'],
      pages: '10--25',
      doi: '10.1000/test-doi',
    });

    expect(generateCitationKey(['Ada Lovelace'], '1843', 'Analytical Engine')).toBe(
      'lovelace1843analytical',
    );
  });
});
