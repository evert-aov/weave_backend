-- Phase 4A migration: Bibliography Library + Shared Document Links + Margin Comments
-- Idempotent PostgreSQL DDL

CREATE TABLE IF NOT EXISTS bibliography_entries (
  _id TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES workspace_owners(_id) ON DELETE CASCADE,
  "citationKey" TEXT NOT NULL,
  "entryType" TEXT NOT NULL DEFAULT 'article',
  title TEXT NOT NULL,
  authors JSONB NOT NULL DEFAULT '[]'::jsonb,
  year TEXT,
  journal TEXT,
  publisher TEXT,
  volume TEXT,
  issue TEXT,
  pages TEXT,
  doi TEXT,
  isbn TEXT,
  url TEXT,
  abstract TEXT,
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bibliography_user_updated
  ON bibliography_entries ("userId", "updatedAt" DESC);

CREATE INDEX IF NOT EXISTS idx_bibliography_user_key
  ON bibliography_entries ("userId", "citationKey");

CREATE TABLE IF NOT EXISTS note_shares (
  _id TEXT PRIMARY KEY,
  "noteId" TEXT NOT NULL REFERENCES notes(_id) ON DELETE CASCADE,
  "ownerId" TEXT NOT NULL REFERENCES workspace_owners(_id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  permission TEXT NOT NULL DEFAULT 'read',
  "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
  "expiresAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_note_shares_note_owner
  ON note_shares ("noteId", "ownerId");

CREATE UNIQUE INDEX IF NOT EXISTS idx_note_shares_token
  ON note_shares (token);

CREATE TABLE IF NOT EXISTS note_comments (
  _id TEXT PRIMARY KEY,
  "noteId" TEXT NOT NULL REFERENCES notes(_id) ON DELETE CASCADE,
  "parentId" TEXT,
  "anchorId" TEXT,
  "anchorQuote" TEXT,
  "authorUserId" TEXT,
  "authorName" TEXT NOT NULL,
  content TEXT NOT NULL,
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_note_comments_note_created
  ON note_comments ("noteId", "createdAt" ASC);

CREATE INDEX IF NOT EXISTS idx_note_comments_parent
  ON note_comments ("parentId");
