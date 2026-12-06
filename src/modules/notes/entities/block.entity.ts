/**
 * Tipos de bloques admitidos en Weave.
 */
export type BlockType =
  'text' | 'canvas' | 'latex' | 'image' | 'sheet' | 'code' | 'mermaid' | 'file' | 'live-embed';

/**
 * Entidad embebida que representa un bloque dentro de un documento.
 */
export class Block {
  id: string;

  type: BlockType;

  order: number;

  content: Record<string, any>;

  metadata?: Record<string, any>;
}
