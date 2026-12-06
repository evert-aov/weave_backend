import {
  buildSearchSnippet,
  extractReferencedNoteIds,
  extractSearchableText,
} from './note-text-extractor';

describe('note-text-extractor', () => {
  it('extracts plain text from block documents without HTML markup', () => {
    const text = extractSearchableText({
      docType: 'block',
      blocks: [
        {
          id: 'b1',
          type: 'text',
          order: 0,
          content: { html: '<h1>Introducción</h1><p>Arquitectura <strong>modular</strong></p>' },
        },
        {
          id: 'b2',
          type: 'code',
          order: 1,
          content: { language: 'ts', code: 'const x = 42;' },
        },
        {
          id: 'b3',
          type: 'latex',
          order: 2,
          content: { formula: 'E = mc^2' },
        },
      ],
    });
    expect(text).toContain('Introducción Arquitectura modular');
    expect(text).toContain('const x = 42;');
    expect(text).toContain('E = mc^2');
    expect(text).not.toContain('<h1>');
  });

  it('extracts text from Word, Sheet, LaTeX and Canvas docData', () => {
    const docText = extractSearchableText({
      docType: 'doc',
      docData: { pages: [{ html: '<p>Capítulo Uno</p>' }] },
    });
    expect(docText).toContain('Capítulo Uno');

    const sheetText = extractSearchableText({
      docType: 'sheet',
      docData: {
        sheets: [{ name: 'Ventas', data: { A1: { raw: 'Producto' }, B1: { raw: '1500' } } }],
      },
    });
    expect(sheetText).toContain('Ventas');
    expect(sheetText).toContain('Producto');
    expect(sheetText).toContain('1500');

    const latexText = extractSearchableText({
      docType: 'latex',
      docData: { source: '\\section{Relatividad}' },
    });
    expect(latexText).toContain('\\section{Relatividad}');

    const canvasText = extractSearchableText({
      docType: 'canvas',
      docData: { elements: [{ text: 'Nodo central' }] },
    });
    expect(canvasText).toContain('Nodo central');
  });

  it('builds a contextual search snippet around matched term', () => {
    const snippet = buildSearchSnippet(
      'Este es un texto largo sobre arquitectura de software y patrones distribuidos en PostgreSQL.',
      'patrones',
      45,
    );
    expect(snippet.toLowerCase()).toContain('patrones');
  });

  it('extracts referenced note IDs from links and live-embed blocks excluding self', () => {
    const selfId = '111111111111111111111111';
    const target1 = '222222222222222222222222';
    const target2 = '333333333333333333333333';
    const refs = extractReferencedNoteIds(
      {
        blocks: [
          {
            id: 'b1',
            type: 'text',
            order: 0,
            content: { html: `<p><a href="/?document=${target1}">Ref</a> y <a href="/?document=${selfId}">Self</a></p>` },
          },
          {
            id: 'b2',
            type: 'live-embed',
            order: 1,
            content: { sourceNoteId: target2, sourceTitle: 'Presupuesto' },
          },
        ],
      },
      selfId,
    );
    expect(refs).toEqual([target1, target2]);
  });
});
