import type { Block } from '../entities/block.entity';

const MAX_SEARCH_TEXT_CHARS = 200_000;

function stripHtml(html: string): string {
  return html
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function appendText(chunks: string[], totalLenRef: { len: number }, raw: unknown): void {
  if (totalLenRef.len >= MAX_SEARCH_TEXT_CHARS || raw == null) return;
  const text = String(raw).replace(/\s+/g, ' ').trim();
  if (!text) return;
  const remaining = MAX_SEARCH_TEXT_CHARS - totalLenRef.len;
  const slice = text.length > remaining ? text.slice(0, remaining) : text;
  chunks.push(slice);
  totalLenRef.len += slice.length + 1;
}

function collectNodeText(node: unknown, chunks: string[], ref: { len: number }, depth = 0): void {
  if (depth > 25 || ref.len >= MAX_SEARCH_TEXT_CHARS || node == null) return;
  if (typeof node === 'string') {
    appendText(chunks, ref, node);
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      if (ref.len >= MAX_SEARCH_TEXT_CHARS) break;
      collectNodeText(item, chunks, ref, depth + 1);
    }
    return;
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (typeof obj['text'] === 'string') appendText(chunks, ref, obj['text']);
    if (typeof obj['label'] === 'string') appendText(chunks, ref, obj['label']);
    if (typeof obj['title'] === 'string') appendText(chunks, ref, obj['title']);
    if (typeof obj['html'] === 'string') appendText(chunks, ref, stripHtml(obj['html']));
    if (Array.isArray(obj['children'])) collectNodeText(obj['children'], chunks, ref, depth + 1);
    if (Array.isArray(obj['nodes'])) collectNodeText(obj['nodes'], chunks, ref, depth + 1);
    if (Array.isArray(obj['content'])) collectNodeText(obj['content'], chunks, ref, depth + 1);
  }
}

function extractSheetGrid(grid: unknown, chunks: string[], ref: { len: number }): void {
  if (!grid || typeof grid !== 'object' || ref.len >= MAX_SEARCH_TEXT_CHARS) return;
  for (const cell of Object.values(grid as Record<string, unknown>)) {
    if (ref.len >= MAX_SEARCH_TEXT_CHARS) break;
    if (!cell || typeof cell !== 'object') continue;
    const c = cell as Record<string, unknown>;
    const val = c['raw'] ?? c['v'] ?? c['value'] ?? c['m'];
    if (typeof val === 'string' || typeof val === 'number') {
      appendText(chunks, ref, val);
    } else if (c['p'] && typeof c['p'] === 'object') {
      const stream = (c['p'] as Record<string, unknown>)['body'];
      collectNodeText(stream, chunks, ref);
    }
  }
}

function extractBlocksText(blocks: Block[] | undefined, chunks: string[], ref: { len: number }): void {
  if (!Array.isArray(blocks)) return;
  for (const block of blocks) {
    if (ref.len >= MAX_SEARCH_TEXT_CHARS) break;
    const content = block?.content ?? {};
    switch (block?.type) {
      case 'text':
        if (typeof content['html'] === 'string' && content['html'].trim()) {
          appendText(chunks, ref, stripHtml(content['html']));
        } else if (content['docData'] && typeof content['docData'] === 'object') {
          extractDocDataText('doc', content['docData'], chunks, ref);
        }
        break;
      case 'code':
        appendText(chunks, ref, content['language']);
        appendText(chunks, ref, content['code']);
        break;
      case 'latex':
        appendText(chunks, ref, content['formula']);
        break;
      case 'mermaid':
        appendText(chunks, ref, content['code'] ?? content['diagram']);
        break;
      case 'image':
        appendText(chunks, ref, content['caption']);
        break;
      case 'file':
        appendText(chunks, ref, content['originalName'] ?? content['name']);
        break;
      case 'sheet':
        extractSheetGrid(content['data'] ?? content['cells'], chunks, ref);
        if (Array.isArray(content['sheets'])) {
          for (const sheet of content['sheets']) {
            if (sheet && typeof sheet === 'object') {
              appendText(chunks, ref, (sheet as Record<string, unknown>)['name']);
              extractSheetGrid((sheet as Record<string, unknown>)['data'] ?? (sheet as Record<string, unknown>)['cellData'], chunks, ref);
            }
          }
        }
        break;
      case 'canvas':
        collectNodeText(content['elements'] ?? content['shapes'] ?? content['nodes'], chunks, ref);
        break;
      case 'live-embed':
        appendText(chunks, ref, content['sourceTitle']);
        appendText(chunks, ref, content['sheetName']);
        if (Array.isArray(content['headers'])) collectNodeText(content['headers'], chunks, ref);
        if (Array.isArray(content['rows'])) collectNodeText(content['rows'], chunks, ref);
        break;
    }
  }
}

function extractDocDataText(docType: string | undefined, docData: any, chunks: string[], ref: { len: number }): void {
  if (!docData || typeof docData !== 'object') return;
  if (docType === 'latex') {
    appendText(chunks, ref, docData.source);
    return;
  }
  if (docType === 'doc') {
    if (Array.isArray(docData.modelSections)) {
      for (const section of docData.modelSections) {
        if (ref.len >= MAX_SEARCH_TEXT_CHARS) break;
        collectNodeText(section?.root ?? section, chunks, ref);
      }
    }
    if (Array.isArray(docData.pages)) {
      for (const page of docData.pages) {
        if (ref.len >= MAX_SEARCH_TEXT_CHARS) break;
        if (typeof page?.html === 'string') appendText(chunks, ref, stripHtml(page.html));
      }
    }
    if (typeof docData.body?.dataStream === 'string') {
      appendText(chunks, ref, docData.body.dataStream);
    }
    return;
  }
  if (docType === 'sheet') {
    const sheets = docData.sheets;
    if (Array.isArray(sheets)) {
      for (const sheet of sheets) {
        if (ref.len >= MAX_SEARCH_TEXT_CHARS) break;
        appendText(chunks, ref, sheet?.name);
        extractSheetGrid(sheet?.data ?? sheet?.cellData, chunks, ref);
      }
    } else if (sheets && typeof sheets === 'object') {
      for (const sheet of Object.values(sheets as Record<string, any>)) {
        if (ref.len >= MAX_SEARCH_TEXT_CHARS) break;
        appendText(chunks, ref, sheet?.name);
        extractSheetGrid(sheet?.data ?? sheet?.cellData, chunks, ref);
      }
    }
    return;
  }
  if (docType === 'canvas') {
    collectNodeText(docData.elements ?? docData.shapes ?? docData.nodes ?? docData.scene?.shapes, chunks, ref);
    return;
  }
  if (docType === 'slide' && Array.isArray(docData.slides)) {
    collectNodeText(docData.slides, chunks, ref);
  }
}

/**
 * Extrae texto plano indexable (máximo 200 000 caracteres) desde bloques o docData
 * sin almacenar imágenes base64 ni marcado HTML crudo.
 */
export function extractSearchableText(note: {
  title?: string;
  lead?: string;
  docType?: string;
  blocks?: Block[];
  docData?: any;
}): string {
  const chunks: string[] = [];
  const ref = { len: 0 };
  if (Array.isArray(note.blocks) && note.blocks.length > 0) {
    extractBlocksText(note.blocks, chunks, ref);
  }
  if (note.docData) {
    extractDocDataText(note.docType, note.docData, chunks, ref);
  }
  return chunks.join('\n').slice(0, MAX_SEARCH_TEXT_CHARS);
}

/**
 * Construye un fragmento contextual alrededor de la primera aparición del término buscado.
 */
export function buildSearchSnippet(text: string, query?: string, maxLen = 180): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (!query || !query.trim()) {
    return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
  }
  const needle = query.trim().toLowerCase();
  const haystack = clean.toLowerCase();
  const idx = haystack.indexOf(needle);
  if (idx === -1) {
    return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
  }
  const leadWindow = Math.floor(maxLen * 0.35);
  const start = Math.max(0, idx - leadWindow);
  const end = Math.min(clean.length, start + maxLen);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
}

const DOC_REF_RE = /\?document=([a-zA-Z0-9_-]{1,200})/g;
const LIVE_SOURCE_RE = /data-weave-live-source="sheet:([a-zA-Z0-9_-]{1,200})/g;

function scanStringsForLinks(node: unknown, ids: Set<string>, depth = 0): void {
  if (depth > 25 || node == null) return;
  if (typeof node === 'string') {
    if (node.includes('?document=')) {
      DOC_REF_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = DOC_REF_RE.exec(node)) !== null) {
        if (match[1]) ids.add(match[1]);
      }
    }
    if (node.includes('data-weave-live-source=')) {
      LIVE_SOURCE_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = LIVE_SOURCE_RE.exec(node)) !== null) {
        if (match[1]) ids.add(match[1]);
      }
    }
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) scanStringsForLinks(item, ids, depth + 1);
    return;
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (typeof obj['sourceNoteId'] === 'string' && obj['sourceNoteId']) {
      ids.add(obj['sourceNoteId']);
    }
    for (const val of Object.values(obj)) {
      scanStringsForLinks(val, ids, depth + 1);
    }
  }
}

/**
 * Extrae los IDs de documentos referenciados mediante enlaces internos (`/?document=...`)
 * o bloques/tablas vinculadas (`live-embed` / `data-weave-live-source`).
 */
export function extractReferencedNoteIds(
  note: { blocks?: Block[]; docData?: any },
  selfId?: string,
): string[] {
  const ids = new Set<string>();
  if (Array.isArray(note.blocks) && note.blocks.length > 0) {
    scanStringsForLinks(note.blocks, ids);
  }
  if (note.docData) {
    scanStringsForLinks(note.docData, ids);
  }
  if (selfId) ids.delete(selfId);
  return Array.from(ids);
}
