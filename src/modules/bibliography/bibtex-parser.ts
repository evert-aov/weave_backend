export interface ParsedBibEntry {
  citationKey: string;
  entryType: string;
  title: string;
  authors: string[];
  year?: string;
  journal?: string;
  publisher?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  doi?: string;
  isbn?: string;
  url?: string;
  abstract?: string;
  tags?: string[];
  notes?: string;
}

function normalizeAsciiSlug(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function generateCitationKey(
  authors: string[] = [],
  year?: string,
  title?: string,
): string {
  const firstAuthor = (authors[0] || '').trim();
  const surnamePart = firstAuthor.includes(',')
    ? firstAuthor.split(',')[0]
    : firstAuthor.split(/\s+/).at(-1) || 'ref';
  const authorSlug = normalizeAsciiSlug(surnamePart) || 'ref';
  const yearMatch = (year || '').match(/\d{4}/);
  const yearSlug = yearMatch ? yearMatch[0] : '';
  const firstWord = ((title || '').trim().split(/\s+/).find((w) => w.length >= 4) ||
    (title || '').trim().split(/\s+/)[0] ||
    'doc');
  const titleSlug = normalizeAsciiSlug(firstWord).slice(0, 14) || 'doc';
  return `${authorSlug}${yearSlug}${titleSlug}`;
}

function cleanFieldValue(raw: string): string {
  let text = raw.trim();
  while (
    (text.startsWith('{') && text.endsWith('}')) ||
    (text.startsWith('"') && text.endsWith('"'))
  ) {
    text = text.slice(1, -1).trim();
  }
  return text.replace(/\s+/g, ' ');
}

function splitAuthors(raw: string): string[] {
  return raw
    .split(/\s+and\s+/i)
    .map((item) => cleanFieldValue(item))
    .filter(Boolean);
}

export function parseBibtex(input: string): ParsedBibEntry[] {
  const source = (input || '').trim();
  if (!source) return [];

  const entries: ParsedBibEntry[] = [];
  let cursor = 0;
  while (cursor < source.length) {
    const atIdx = source.indexOf('@', cursor);
    if (atIdx === -1) break;
    const braceStart = source.indexOf('{', atIdx);
    if (braceStart === -1) break;

    const entryType = source
      .slice(atIdx + 1, braceStart)
      .trim()
      .toLowerCase();
    if (!entryType || entryType === 'comment' || entryType === 'preamble' || entryType === 'string') {
      cursor = braceStart + 1;
      continue;
    }

    let depth = 0;
    let inQuotes = false;
    let endIdx = -1;
    for (let i = braceStart; i < source.length; i++) {
      const ch = source[i];
      if (ch === '"' && source[i - 1] !== '\\') {
        inQuotes = !inQuotes;
      } else if (!inQuotes) {
        if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            endIdx = i;
            break;
          }
        }
      }
    }

    if (endIdx === -1) break;
    cursor = endIdx + 1;

    const body = source.slice(braceStart + 1, endIdx).trim();
    const firstComma = body.indexOf(',');
    if (firstComma === -1) continue;

    const citationKey = body.slice(0, firstComma).trim();
    const fieldsBody = body.slice(firstComma + 1);
    const fields: Record<string, string> = {};

    let fIdx = 0;
    while (fIdx < fieldsBody.length) {
      while (fIdx < fieldsBody.length && /[\s,]/.test(fieldsBody[fIdx])) fIdx++;
      if (fIdx >= fieldsBody.length) break;

      const eqIdx = fieldsBody.indexOf('=', fIdx);
      if (eqIdx === -1) break;
      const fieldName = fieldsBody.slice(fIdx, eqIdx).trim().toLowerCase();
      fIdx = eqIdx + 1;
      while (fIdx < fieldsBody.length && /\s/.test(fieldsBody[fIdx])) fIdx++;

      let rawValue = '';
      if (fieldsBody[fIdx] === '{') {
        let d = 0;
        const startVal = fIdx;
        while (fIdx < fieldsBody.length) {
          if (fieldsBody[fIdx] === '{') d++;
          else if (fieldsBody[fIdx] === '}') {
            d--;
            if (d === 0) {
              fIdx++;
              break;
            }
          }
          fIdx++;
        }
        rawValue = fieldsBody.slice(startVal, fIdx);
      } else if (fieldsBody[fIdx] === '"') {
        const startVal = fIdx;
        fIdx++;
        while (fIdx < fieldsBody.length && (fieldsBody[fIdx] !== '"' || fieldsBody[fIdx - 1] === '\\')) {
          fIdx++;
        }
        fIdx++;
        rawValue = fieldsBody.slice(startVal, fIdx);
      } else {
        const startVal = fIdx;
        while (fIdx < fieldsBody.length && fieldsBody[fIdx] !== ',') fIdx++;
        rawValue = fieldsBody.slice(startVal, fIdx);
      }
      if (fieldName) fields[fieldName] = cleanFieldValue(rawValue);
    }

    const title = fields['title'] || 'Untitled';
    const authors = fields['author'] ? splitAuthors(fields['author']) : [];
    const year = fields['year'];
    const tags = fields['keywords']
      ? fields['keywords'].split(/[,;]/).map((t) => t.trim()).filter(Boolean)
      : [];

    entries.push({
      citationKey: citationKey || generateCitationKey(authors, year, title),
      entryType,
      title,
      authors,
      year,
      journal: fields['journal'] || fields['booktitle'],
      publisher: fields['publisher'],
      volume: fields['volume'],
      issue: fields['number'] || fields['issue'],
      pages: fields['pages'],
      doi: fields['doi'],
      isbn: fields['isbn'],
      url: fields['url'],
      abstract: fields['abstract'],
      tags,
      notes: fields['note'],
    });
  }

  return entries;
}

const RIS_TYPE_MAP: Record<string, string> = {
  JOUR: 'article',
  BOOK: 'book',
  CHAP: 'incollection',
  CONF: 'inproceedings',
  CPAPER: 'inproceedings',
  THES: 'phdthesis',
  RPRT: 'techreport',
  ELEC: 'misc',
};

export function parseRis(input: string): ParsedBibEntry[] {
  const lines = (input || '').split(/\r?\n/);
  const entries: ParsedBibEntry[] = [];
  let current: Partial<ParsedBibEntry> & { startPage?: string; endPage?: string } | null = null;

  const flush = () => {
    if (!current || !current.title) {
      current = null;
      return;
    }
    const pages =
      current.startPage && current.endPage
        ? `${current.startPage}--${current.endPage}`
        : current.startPage;
    entries.push({
      citationKey:
        current.citationKey ||
        generateCitationKey(current.authors || [], current.year, current.title),
      entryType: current.entryType || 'article',
      title: current.title,
      authors: current.authors || [],
      year: current.year,
      journal: current.journal,
      publisher: current.publisher,
      volume: current.volume,
      issue: current.issue,
      pages,
      doi: current.doi,
      isbn: current.isbn,
      url: current.url,
      abstract: current.abstract,
      tags: current.tags || [],
    });
    current = null;
  };

  for (const rawLine of lines) {
    const match = rawLine.match(/^([A-Z0-9]{2})\s{1,}-\s?(.*)$/);
    if (!match) continue;
    const [, tag, val] = match;
    const value = val.trim();
    if (tag === 'TY') {
      flush();
      current = {
        entryType: RIS_TYPE_MAP[value.toUpperCase()] || 'article',
        authors: [],
        tags: [],
      };
      continue;
    }
    if (!current) continue;
    if (tag === 'ER') {
      flush();
      continue;
    }
    switch (tag) {
      case 'TI':
      case 'T1':
        current.title = current.title || value;
        break;
      case 'AU':
      case 'A1':
        if (value) current.authors!.push(value);
        break;
      case 'PY':
      case 'Y1': {
        const y = value.match(/\d{4}/);
        if (y) current.year = y[0];
        break;
      }
      case 'JO':
      case 'JF':
      case 'T2':
        current.journal = current.journal || value;
        break;
      case 'PB':
        current.publisher = value;
        break;
      case 'VL':
        current.volume = value;
        break;
      case 'IS':
        current.issue = value;
        break;
      case 'SP':
        current.startPage = value;
        break;
      case 'EP':
        current.endPage = value;
        break;
      case 'DO':
        current.doi = value;
        break;
      case 'SN':
        current.isbn = value;
        break;
      case 'UR':
        current.url = value;
        break;
      case 'AB':
        current.abstract = value;
        break;
      case 'KW':
        if (value) current.tags!.push(value);
        break;
    }
  }
  flush();
  return entries;
}

export function serializeBibtex(entries: Array<Partial<ParsedBibEntry>>): string {
  return entries
    .map((entry) => {
      const key = entry.citationKey || generateCitationKey(entry.authors, entry.year, entry.title);
      const type = entry.entryType || 'article';
      const lines: string[] = [];
      const push = (k: string, v?: string | null) => {
        if (v && v.trim()) lines.push(`  ${k} = {${v.trim()}}`);
      };
      push('title', entry.title);
      if (entry.authors?.length) push('author', entry.authors.join(' and '));
      push('year', entry.year);
      push('journal', entry.journal);
      push('publisher', entry.publisher);
      push('volume', entry.volume);
      push('number', entry.issue);
      push('pages', entry.pages);
      push('doi', entry.doi);
      push('isbn', entry.isbn);
      push('url', entry.url);
      if (entry.tags?.length) push('keywords', entry.tags.join(', '));
      push('abstract', entry.abstract);
      return `@${type}{${key},\n${lines.join(',\n')}\n}`;
    })
    .join('\n\n');
}
