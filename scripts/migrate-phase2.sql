-- Migración idempotente Fase 2 para PostgreSQL (Weave)
-- Agrega tabla de enlaces entre documentos (Backlinks y Grafo de Conocimiento).

CREATE TABLE IF NOT EXISTS note_links (
  "_id" text PRIMARY KEY,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "userId" text NOT NULL REFERENCES workspace_owners("_id"),
  "sourceNoteId" text NOT NULL REFERENCES notes("_id") ON DELETE CASCADE,
  "targetNoteId" text NOT NULL REFERENCES notes("_id") ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "IDX_note_links_userId_source_target"
  ON note_links ("userId", "sourceNoteId", "targetNoteId");

CREATE INDEX IF NOT EXISTS "IDX_note_links_userId_targetNoteId"
  ON note_links ("userId", "targetNoteId");
