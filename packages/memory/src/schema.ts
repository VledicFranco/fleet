// The memory database's tables: episodes and facts, each with an FTS5 index kept in step by triggers (external content,
// so the text is stored once) and a vector column filled later by the indexer; `meta` records which embedding model
// and size the vectors were made with, so a change of model clears them instead of mixing spaces.
import type { DatabaseSync } from 'node:sqlite';
import { OWNER_SAID } from './types.ts';

const TOKENIZE = `tokenize='unicode61 remove_diacritics 2'`;

/**
 * Columns added since the first release, each empty until written. A row's `domain` is the id of the owner's domain it was
 * kept from (ADR-021), null for none; a fact's `session_id` is the session it follows into another, never shown, and its `chain`
 * the first of the facts that replaced one another up to it, null for one that neither replaced any nor was.
 */
const LATER = {
  episodes: ['by_owner INTEGER', 'domain TEXT'],
  facts: ['quote TEXT', 'day TEXT', 'domain TEXT', 'general INTEGER', 'session_id TEXT', 'chain INTEGER'],
} as const;

/**
 * A fact's words whatever their case, in SQL: a trigger can call nothing of ours, as the release before this one runs it too.
 * SQLite's own `lower` leaves an accented letter as it is, so Spanish's are turned here; another alphabet's stay as written.
 */
export const anyCase = (sql: string): string => [...'ÁÉÍÓÚÜÑ'].reduce((s, c) => `replace(${s}, '${c}', '${c.toLowerCase()}')`, `lower(${sql})`);

/** Creates what is missing; safe on every start. */
export function migrate(db: DatabaseSync): void {
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA secure_delete = ON; -- what is erased is overwritten in the file, not only given free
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
  for (const [table, columns] of Object.entries(LATER)) {
    const have = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    for (const c of columns) if (!have.includes(c.split(' ')[0])) db.exec(`ALTER TABLE ${table} ADD COLUMN ${c}`);
  }
  // What the owner said is read at every start of Lysica's conversation: a handful among every worker's prompts and replies.
  db.exec(`CREATE INDEX IF NOT EXISTS episodes_owner ON episodes(at, session_id) WHERE ${OWNER_SAID}`);
  // What moves with a session (A-18) is looked up for every session as a hub starts to serve: without reading a row that is where it belongs.
  db.exec(`CREATE INDEX IF NOT EXISTS episodes_filed ON episodes(session_id, domain);
    CREATE INDEX IF NOT EXISTS facts_filed ON facts(session_id, domain) WHERE session_id IS NOT NULL;`);
  // What a fact replaced is looked up for every one a search finds, and facts are never aged out.
  db.exec('CREATE INDEX IF NOT EXISTS facts_chain ON facts(chain) WHERE chain IS NOT NULL');
  // What must hold whichever release writes is a trigger, the file's own. A file keeps the trigger it has: one that changes later needs a new name.
  // A fact that names no session is filed where the one it replaces is, or a search there would find neither. One the owner marked
  // as general stays so when the owner replaces it, or when its replacement is the very words they marked, trusted no less, and
  // brings no quote but the owner's and no web address: that one a hit tells in every domain (a quote it does not: source.ts).
  db.exec(`CREATE TRIGGER IF NOT EXISTS facts_replaced AFTER UPDATE OF replaced_by ON facts WHEN new.replaced_by IS NOT NULL BEGIN
    UPDATE facts SET domain = new.domain, session_id = new.session_id WHERE id = new.replaced_by AND session_id IS NULL;
    UPDATE facts SET general = new.general WHERE id = new.replaced_by
      AND (author = 'owner' OR (subject = new.subject AND text = new.text AND (integrity = new.integrity OR new.integrity = 'untrusted')
        AND (source = 'owner' OR (quote IS NULL AND source NOT LIKE 'http%'))));
    UPDATE facts SET chain = coalesce(new.chain, new.id) WHERE id IN (new.id, new.replaced_by);
  END`);
  // The chains from before the trigger was in the file.
  db.exec(`WITH RECURSIVE line(id, first) AS (
      SELECT id, id FROM facts WHERE replaced_by IS NOT NULL AND id NOT IN (SELECT replaced_by FROM facts WHERE replaced_by IS NOT NULL)
      UNION ALL SELECT f.replaced_by, line.first FROM line JOIN facts f ON f.id = line.id WHERE f.replaced_by IS NOT NULL)
    UPDATE facts SET chain = line.first FROM line WHERE facts.id = line.id AND facts.chain IS NOT line.first`);
  // A forgotten note's quote and source go with its words (A-18), and so does every version it replaced that said the same about
  // the same: else the words forgotten would stay in one she no longer sees. Those that said something else keep theirs.
  db.exec(`CREATE TRIGGER IF NOT EXISTS facts_forgotten AFTER UPDATE OF closed ON facts WHEN new.closed = 'forgotten' BEGIN
    UPDATE facts SET source = NULL, quote = NULL, day = NULL, domain = NULL, general = NULL, session_id = NULL WHERE id = new.id;
    UPDATE facts SET closed = 'forgotten', subject = '', text = '', embedding = NULL, embed_after = new.embed_after,
        source = NULL, quote = NULL, day = NULL, domain = NULL, general = NULL, session_id = NULL
      WHERE chain = new.chain AND id < new.id AND subject = old.subject AND ${anyCase('text')} = ${anyCase('old.text')};
  END`);
}

/** The tables the indexer fills with vectors. */
export const VECTOR_TABLES = ['facts', 'episodes'] as const;
export type VectorTable = (typeof VECTOR_TABLES)[number];
