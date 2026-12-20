// The memory database's tables: episodes and facts, each with an FTS5 index kept in step by triggers (external content,
// so the text is stored once) and a vector column filled later by the indexer; `meta` records which embedding model
// and size the vectors were made with, so a change of model clears them instead of mixing spaces.
import type { DatabaseSync } from 'node:sqlite';
import { OWNER_SAID } from './types.ts';

const TOKENIZE = `tokenize='unicode61 remove_diacritics 2'`;

/** Creates what is missing; safe on every start. */
export function migrate(db: DatabaseSync): void {
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

    CREATE TABLE IF NOT EXISTS episodes (
      id INTEGER PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL, session_id TEXT, node_id TEXT,
      title TEXT NOT NULL, context TEXT NOT NULL, text TEXT NOT NULL CHECK (length(text) <= 4000),
      integrity TEXT NOT NULL, hash TEXT NOT NULL UNIQUE,
      embedding BLOB, embed_tries INTEGER NOT NULL DEFAULT 0, embed_after TEXT
    );
    CREATE INDEX IF NOT EXISTS episodes_session ON episodes(session_id);
    CREATE INDEX IF NOT EXISTS episodes_at ON episodes(at);
    CREATE INDEX IF NOT EXISTS episodes_pending ON episodes(embed_after) WHERE embedding IS NULL;
    CREATE VIRTUAL TABLE IF NOT EXISTS episodes_fts USING fts5(context, text, content='episodes', content_rowid='id', ${TOKENIZE});
    CREATE TRIGGER IF NOT EXISTS episodes_ai AFTER INSERT ON episodes BEGIN
      INSERT INTO episodes_fts(rowid, context, text) VALUES (new.id, new.context, new.text);
    END;
    CREATE TRIGGER IF NOT EXISTS episodes_ad AFTER DELETE ON episodes BEGIN
      INSERT INTO episodes_fts(episodes_fts, rowid, context, text) VALUES ('delete', old.id, old.context, old.text);
    END;

    CREATE TABLE IF NOT EXISTS facts (
      id INTEGER PRIMARY KEY, kind TEXT NOT NULL, subject TEXT NOT NULL CHECK (length(subject) <= 80),
      text TEXT NOT NULL CHECK (length(text) <= 600), author TEXT NOT NULL, integrity TEXT NOT NULL,
      valid_from TEXT NOT NULL, valid_to TEXT, closed TEXT CHECK (closed IN ('replaced', 'forgotten')),
      replaced_by INTEGER, source TEXT,
      embedding BLOB, embed_tries INTEGER NOT NULL DEFAULT 0, embed_after TEXT
    );
    CREATE INDEX IF NOT EXISTS facts_open ON facts(valid_to, kind);
    CREATE INDEX IF NOT EXISTS facts_pending ON facts(embed_after) WHERE embedding IS NULL;
    CREATE VIRTUAL TABLE IF NOT EXISTS facts_fts USING fts5(subject, text, content='facts', content_rowid='id', ${TOKENIZE});
    CREATE TRIGGER IF NOT EXISTS facts_ai AFTER INSERT ON facts BEGIN
      INSERT INTO facts_fts(rowid, subject, text) VALUES (new.id, new.subject, new.text);
    END;
    CREATE TRIGGER IF NOT EXISTS facts_ad AFTER DELETE ON facts BEGIN
      INSERT INTO facts_fts(facts_fts, rowid, subject, text) VALUES ('delete', old.id, old.subject, old.text);
    END;
    CREATE TRIGGER IF NOT EXISTS facts_au AFTER UPDATE OF subject, text ON facts BEGIN
      INSERT INTO facts_fts(facts_fts, rowid, subject, text) VALUES ('delete', old.id, old.subject, old.text);
      INSERT INTO facts_fts(rowid, subject, text) VALUES (new.id, new.subject, new.text);
    END;
  `);
  // Later columns. The release before this one may write here for a while more (ADR-006): it names its columns and leaves these empty.
  const have = db.prepare('PRAGMA table_info(episodes)').all().map((c) => c.name);
  if (!have.includes('by_owner')) db.exec('ALTER TABLE episodes ADD COLUMN by_owner INTEGER');
  // What the owner said is read at every start of Lysica's conversation: a handful among every worker's prompts and replies.
  db.exec(`CREATE INDEX IF NOT EXISTS episodes_owner ON episodes(at, session_id) WHERE ${OWNER_SAID}`);
}

/** The tables the indexer fills with vectors. */
export const VECTOR_TABLES = ['facts', 'episodes'] as const;
export type VectorTable = (typeof VECTOR_TABLES)[number];
