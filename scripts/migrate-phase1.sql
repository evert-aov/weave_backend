-- Migración idempotente Fase 1 para PostgreSQL (Weave)
-- Agrega favoritos, estados, papelera (soft-delete), búsqueda Full-Text e historial de versiones.

ALTER TABLE notes ADD COLUMN IF NOT EXISTS "isFavorite" boolean NOT NULL DEFAULT false;
ALTER TABLE notes ADD COLUMN IF NOT EXISTS "status" text NOT NULL DEFAULT 'draft';
ALTER TABLE notes ADD COLUMN IF NOT EXISTS "deletedAt" timestamptz(3) NULL;
ALTER TABLE notes ADD COLUMN IF NOT EXISTS "searchText" text NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS "IDX_notes_userId_deletedAt_updatedAt"
  ON notes ("userId", "deletedAt", "updatedAt");

CREATE INDEX IF NOT EXISTS "IDX_notes_userId_isFavorite"
  ON notes ("userId", "isFavorite");

CREATE INDEX IF NOT EXISTS "IDX_notes_fulltext_gin"
  ON notes USING GIN (
    to_tsvector(
      'simple',
      coalesce("title", '') || ' ' || coalesce("lead", '') || ' ' || coalesce("searchText", '')
    )
  );

CREATE TABLE IF NOT EXISTS note_versions (
  "_id" text PRIMARY KEY,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "noteId" text NOT NULL REFERENCES notes("_id") ON DELETE CASCADE,
  "userId" text NOT NULL REFERENCES workspace_owners("_id"),
  "label" text NOT NULL DEFAULT '',
  "source" text NOT NULL DEFAULT 'auto',
  "title" text NOT NULL DEFAULT '',
  "docType" text NOT NULL DEFAULT 'block',
  "snapshotFile" text NOT NULL,
  "sizeBytes" integer NOT NULL DEFAULT 0,
  "excerpt" text NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS "IDX_note_versions_userId_noteId_createdAt"
  ON note_versions ("userId", "noteId", "createdAt");
