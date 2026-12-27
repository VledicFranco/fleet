// Fleet's memory store on node:sqlite: episodes are appended (cut into fragments, secrets redacted, the same fragment
// stored once), facts are remembered, replaced and forgotten under caps and the integrity rule, and the indexer claims
// rows that still need a vector. Words are searchable the moment a row lands; meaning once its vector does.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { visible } from '@fleet/protocol';
import { anyCase, migrate, type VectorTable } from './schema.ts';
import { fromOutside, QUOTE_MAX, sourceText } from './source.ts';
import { contextLine, digest, fragments, quoteFinder, redact, rejoined, subjectOf } from './text.ts';
import { toBlob } from './rank.ts';
import {
  FACT_KINDS, MemoryRefused, OWNER_SAID, atLeast, integrityOf, lower, trustOfRow,
  type Episode, type EpisodeKind, type Fact, type FactKind, type Integrity, type NewEpisode, type NewFact,
} from './types.ts';

type Row = Record<string, unknown>;

/**
 * Caps on facts, per author, so a runaway or poisoned writer cannot flood what Lysica reads (CreditComex ADR-044's
 * lesson), nor use up the owner's room: Lysica's facts count against her caps only.
 */
export const FACT_LIMITS = { minChars: 3, maxChars: 600, maxSubject: 80, maxOpen: 500, maxNewPerDay: 60 } as const;
/** An embedding claim lapses after 2 minutes; a row is tried 5 times, backing off 2^n minutes up to a day. */
export const EMBED_CLAIM_MS = 120_000;
export const EMBED_MAX_TRIES = 5;
const NEVER = '9999-12-31T00:00:00.000Z';

const episodeOf = (r: Row): Episode => ({
  id: Number(r.id), at: String(r.at), kind: r.kind as EpisodeKind, sessionId: (r.session_id as string) ?? null,
  nodeId: (r.node_id as string) ?? null, title: String(r.title), context: String(r.context), text: String(r.text),
  integrity: trustOfRow(r),
});

const factOf = (r: Row): Fact => ({
  id: Number(r.id), kind: r.kind as FactKind, subject: String(r.subject), text: String(r.text), author: r.author as Fact['author'],
  integrity: r.integrity as Integrity, validFrom: String(r.valid_from), validTo: (r.valid_to as string) ?? null,
  closed: (r.closed as Fact['closed']) ?? null, replacedBy: r.replaced_by == null ? null : Number(r.replaced_by),
  source: (r.source as string) ?? null, quote: (r.quote as string) ?? null, day: (r.day as string) ?? String(r.valid_from).slice(0, 10),
  domain: (r.domain as string) ?? null, general: r.general === 1,
});

/** A fact that is still kept, without its words; `closed` is null for one that stands. */
export type StillKept = Pick<Fact, 'id' | 'author' | 'integrity' | 'closed'>;
export interface Pending { table: VectorTable; id: number; text: string; title: string | null }

export class MemoryStore {
  readonly db: DatabaseSync;

  /** `file` is a path, or `:memory:` for a test. */
  constructor(file: string) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    migrate(this.db);
  }

  close(): void { this.db.close(); }

  // ---- episodes ----

  /** Appends an episode as fragments; returns how many fragments were new. Secrets are replaced by `[redacted]`. */
  addEpisode(e: NewEpisode): number {
    const clean = redact(visible(e.text)).text;
    const context = contextLine(e.title, e.where, e.at);
    const ins = this.db.prepare(`INSERT OR IGNORE INTO episodes (at, kind, session_id, node_id, title, context, text, integrity, hash, by_owner, domain)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const byOwner = e.kind === 'prompt' && e.integrity === 'principal' ? 1 : null;
    let added = 0;
    for (const [i, frag] of fragments(clean).entries()) {
      const hash = digest(e.kind, e.sessionId ?? '', e.at, String(i), frag);
      added += Number(ins.run(e.at, e.kind, e.sessionId, e.nodeId, e.title.slice(0, 120), context, frag, e.integrity, hash, byOwner, e.domain ?? null).changes);
    }
    return added;
  }

  episode(id: number): Episode | null {
    const r = this.db.prepare('SELECT * FROM episodes WHERE id = ?').get(id) as Row | undefined;
    return r ? episodeOf(r) : null;
  }

  /** The owner's latest messages to Lysica, newest first, each by its first piece, and how many there are in all. */
  ownerSaid(limit: number): { latest: Episode[]; total: number } {
    const said = `SELECT min(id) id FROM episodes WHERE ${OWNER_SAID} GROUP BY at, session_id`;
    const ids = this.db.prepare(`${said} ORDER BY at DESC, session_id DESC LIMIT ?`).all(limit) as Row[];
    return { latest: ids.map((r) => this.episode(Number(r.id))!), total: Number((this.db.prepare(`SELECT count(*) n FROM (${said})`).get() as Row).n) };
  }

  /**
   * When the quoted words were last said (`quoteFinder`): in a text of the owner's to Lysica, or in one a session took or
   * answered. Null when none that is recorded holds them.
   */
  private said(by: 'owner' | { session: string }, quote: string): string | null {
    const holds = quoteFinder(quote);
    if (!holds) return null;
    const where = by === 'owner' ? OWNER_SAID : 'session_id = ?';
    const rows = this.db.prepare(`SELECT at, session_id, kind, text FROM episodes WHERE ${where} ORDER BY at DESC, session_id, kind, id`)
      .iterate(...(by === 'owner' ? [] : [by.session])) as Iterable<Row>;
    let text: Row[] = []; // the pieces of one, read one after the other
    const inIt = () => text.length > 0 && holds(rejoined(text.map((r) => String(r.text))));
    for (const r of rows) {
      const [first] = text;
      if (first && (first.at !== r.at || first.session_id !== r.session_id || first.kind !== r.kind)) {
        if (inIt()) break;
        text = [];
      }
      text.push(r);
    }
    return inIt() ? String(text[0].at) : null;
  }

  /**
   * The domain a session's episodes are in (null: none), or undefined when nothing of it is kept: for a session gone from the
   * hub's list. One with a domain comes first: the release before this one may have written the last ones, without any.
   */
  sessionDomain(sessionId: string): string | null | undefined {
    const r = this.db.prepare('SELECT domain FROM episodes WHERE session_id = ? ORDER BY domain IS NULL, at DESC LIMIT 1').get(sessionId) as Row | undefined;
    return r && ((r.domain as string) ?? null);
  }

  /** Files everything kept from a session, its episodes and the notes that follow it, in `domain` (null: none); returns how many rows moved. */
  moveSession(sessionId: string, domain: string | null): number {
    const move = (table: VectorTable) => Number(this.db.prepare(`UPDATE ${table} SET domain = ? WHERE session_id = ? AND domain IS NOT ?`).run(domain, sessionId, domain).changes);
    return move('episodes') + move('facts');
  }

  /** The same for many sessions, each with its domain, together or not at all: one write to the disk, however many move. */
  moveSessions(to: Iterable<readonly [sessionId: string, domain: string | null]>): number {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      let moved = 0;
      for (const [id, domain] of to) moved += this.moveSession(id, domain);
      this.db.exec('COMMIT');
      return moved;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** Forgets everything a session said and was told (when the owner forgets the session); a fact kept from it stays, with the words it quotes. */
  dropSession(sessionId: string): number {
    return Number(this.db.prepare('DELETE FROM episodes WHERE session_id = ?').run(sessionId).changes);
  }

  /** Deletes episodes older than `before` (ISO); facts are never aged out, only replaced or forgotten. */
  pruneEpisodes(before: string): number {
    return Number(this.db.prepare('DELETE FROM episodes WHERE at < ?').run(before).changes);
  }

  // ---- facts ----

  /**
   * Remembers a fact, or replaces a standing one. Refused (MemoryRefused) when it is too short or long, holds a secret,
   * is over the caps, or would replace a fact written by someone more trusted (Lysica cannot overwrite the owner), or when
   * Lysica says it comes from the owner or a session and quotes no words of theirs (A-18). The same open text about the same
   * subject from the same domain is the same fact: remembering it again returns the standing one as it is, unless `replaces` names
   * that one and the new one a source. One that names no session is filed where the one it replaces is (a trigger: schema.ts).
   */
  remember(f: NewFact, now = new Date().toISOString()): { fact: Fact; replaced: Fact | null; existing: boolean } {
    if (!(FACT_KINDS as readonly string[]).includes(f.kind)) throw new MemoryRefused('bad_kind', `a fact's kind is one of ${FACT_KINDS.join(', ')}`);
    const text = visible(f.text).replace(/\s+/g, ' ').trim();
    const subject = subjectOf(f.subject);
    if (text.length < FACT_LIMITS.minChars || !subject) throw new MemoryRefused('too_short', 'a fact needs a subject and at least a few words');
    if (text.length > FACT_LIMITS.maxChars || subject.length > FACT_LIMITS.maxSubject) {
      throw new MemoryRefused('too_long', `a fact is at most ${FACT_LIMITS.maxChars} characters and its subject ${FACT_LIMITS.maxSubject}`);
    }
    if (redact(`${subject} ${text}`).redacted) throw new MemoryRefused('secret', 'memory never holds a credential, token or password');
    const from = this.origin(f);
    const outside = f.author === 'lysica' && from.outside;
    const integrity = outside ? 'untrusted' : f.taint ? lower(integrityOf(f.author), f.taint) : integrityOf(f.author);
    let old = f.replaces == null ? null : this.fact(f.replaces);
    const domain = f.session ? f.session.domain : old?.domain ?? null;
    const same = this.db.prepare('SELECT * FROM facts WHERE valid_to IS NULL AND subject = ? AND text = ? AND domain IS ?').get(subject, text, domain) as Row | undefined;
    if (same && !(Number(same.id) === f.replaces && from.named)) return { fact: factOf(same), replaced: null, existing: true };

    if (f.replaces != null) {
      if (!old) throw new MemoryRefused('unknown_fact', `there is no fact ${f.replaces}`);
      if (old.closed) throw new MemoryRefused('closed', `fact ${old.id} was already ${old.closed}`);
      // A writer may always replace their own fact (stored at their integrity now); another's only from as high.
      if (old.author !== f.author && !atLeast(integrity, old.integrity)) throw new MemoryRefused('outranked', `fact ${old.id} was written by the owner; only the owner replaces it`);
    }
    const open = Number((this.db.prepare('SELECT count(*) n FROM facts WHERE valid_to IS NULL AND author = ?').get(f.author) as Row).n);
    if (!old && open >= FACT_LIMITS.maxOpen) throw new MemoryRefused('cap', `memory holds ${FACT_LIMITS.maxOpen} standing facts: replace or forget one first`);
    const today = Number((this.db.prepare('SELECT count(*) n FROM facts WHERE valid_from >= ? AND author = ?').get(now.slice(0, 10), f.author) as Row).n);
    if (today >= FACT_LIMITS.maxNewPerDay) throw new MemoryRefused('daily_cap', `at most ${FACT_LIMITS.maxNewPerDay} facts a day`);

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const id = Number(this.db.prepare(`INSERT INTO facts (kind, subject, text, author, integrity, valid_from, source, quote, day, domain, session_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(f.kind, subject, text, f.author, integrity, now, from.source, from.quote, (from.said ?? now).slice(0, 10), domain, f.session?.id ?? null).lastInsertRowid);
      if (old) this.db.prepare(`UPDATE facts SET valid_to = ?, closed = 'replaced', replaced_by = ? WHERE id = ?`).run(now, id, old.id);
      this.db.exec('COMMIT');
      return { fact: this.fact(id)!, replaced: old ? this.fact(old.id) : null, existing: false };
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /**
   * What a new note keeps of where it comes from: its source and quote as stored, when Fleet recorded the quoted words, whether
   * its writer named a source at all, and whether what it quotes is outside text.
   */
  private origin(f: NewFact): { source: string | null; quote: string | null; said: string | null; named: boolean; outside: boolean } {
    const quote = visible(f.quote ?? '').replace(/\s+/g, ' ').trim() || null;
    if (!f.source || typeof f.source === 'string') {
      if (quote) throw new MemoryRefused('bad_source', 'a quote needs the source it is from');
      return { source: f.source ?? null, quote: null, said: null, named: false, outside: false };
    }
    const source = sourceText(f.source);
    if (quote && quote.length > QUOTE_MAX) throw new MemoryRefused('too_long', `a quote is at most ${QUOTE_MAX} characters: the words the note rests on, no more`);
    if (redact(`${source} ${quote ?? ''}`).redacted) throw new MemoryRefused('secret', 'memory never holds a credential, token or password, in a quote or an address either');
    const by = f.source.kind === 'owner' ? 'owner' : f.session ? { session: f.session.id } : null;
    const said = quote && by ? this.said(by, quote) : null;
    if (!said && f.author === 'lysica' && (f.source.kind === 'owner' || f.source.kind === 'session')) {
      throw new MemoryRefused('not_recorded', `Fleet recorded no such words from ${f.source.kind === 'owner' ? 'the owner to you' : 'that session'}: quote exactly what was said `
        + '(it keeps the first 2,000 characters of a prompt and 4,000 of a reply), or leave out the source and the quote and keep the note as your own');
    }
    return { source, quote, said, named: true, outside: quote !== null && fromOutside(f.source) };
  }

  /** Marks a standing fact as true in every domain, or takes the mark back. Whether the caller may is the hub's to decide: the owner alone. */
  markGeneral(id: number, general: boolean): Fact {
    const f = this.fact(id);
    if (!f) throw new MemoryRefused('unknown_fact', `there is no fact ${id}`);
    if (f.closed) throw new MemoryRefused('closed', `fact ${id} was already ${f.closed}`);
    this.db.prepare('UPDATE facts SET general = ? WHERE id = ?').run(general ? 1 : null, id);
    return this.fact(id)!;
  }

  /**
   * Forgets a fact: it is closed and its subject and words are erased at once (a forgotten thing is gone,
   * unlike a replaced one, which keeps what Fleet used to believe), its source and its quote with them, and so are the facts it
   * replaced that said the same (a trigger of the file's: schema.ts), in `also`. `stillKept` names what is left of the matter: its
   * versions that said something else, or stand, the same words kept as another fact, and a fact whose quote holds (`quoteFinder`) those
   * words, or a quote that went with them: one sentence may bear out two. A replaced one can be forgotten too: a
   * hit on the one that replaced it tells its words. Lysica forgets only what she wrote, and hers never replaced one of the owner's.
   */
  forget(id: number, by: Fact['author'], now = new Date().toISOString()): { fact: Fact; also: number[]; stillKept: StillKept[] } {
    const f = this.fact(id);
    if (!f) throw new MemoryRefused('unknown_fact', `there is no fact ${id}`);
    if (f.closed === 'forgotten') throw new MemoryRefused('closed', `fact ${id} was already forgotten`);
    if (!atLeast(integrityOf(by), f.integrity)) throw new MemoryRefused('outranked', `fact ${id} was written by the owner; only the owner forgets it`);
    const others = this.db.prepare(`SELECT o.id, o.quote, (o.chain = f.chain OR ${anyCase('o.text')} = ${anyCase('f.text')}) AS related
      FROM facts f JOIN facts o ON o.id <> f.id AND o.closed IS NOT 'forgotten' WHERE f.id = ? AND (related OR o.quote IS NOT NULL) ORDER BY o.id DESC`).all(id) as Row[];
    this.db.prepare(`UPDATE facts SET valid_to = coalesce(valid_to, ?), closed = 'forgotten', subject = '', text = '', embedding = NULL, embed_after = ? WHERE id = ?`).run(now, NEVER, id);
    const also = others.filter((o) => o.related && this.fact(Number(o.id))!.closed === 'forgotten');
    const gone = [f.text, f.quote, ...also.map((o) => o.quote)].flatMap((w) => quoteFinder(String(w ?? '')) ?? []);
    const kept = others.filter((o) => !also.includes(o) && (o.related || gone.some((inIt) => inIt(rejoined([String(o.quote)])))));
    return {
      fact: this.fact(id)!, also: also.map((o) => Number(o.id)),
      stillKept: kept.map((o) => { const { id: other, author, integrity, closed } = this.fact(Number(o.id))!; return { id: other, author, integrity, closed }; }),
    };
  }

  fact(id: number): Fact | null {
    const r = this.db.prepare('SELECT * FROM facts WHERE id = ?').get(id) as Row | undefined;
    return r ? factOf(r) : null;
  }

  /** What held before this fact did: the last of those it replaced, one after the other, that said something else, or was forgotten; null for none. */
  heldBefore(id: number): Fact | null {
    const r = this.db.prepare(`SELECT o.* FROM facts f JOIN facts o ON o.chain = f.chain AND o.id < f.id
      WHERE f.id = ? AND ${anyCase('o.text')} <> ${anyCase('f.text')} ORDER BY o.id DESC LIMIT 1`).get(id) as Row | undefined;
    return r ? factOf(r) : null;
  }

  /** Standing facts (newest first), or also the closed ones; optionally of one kind or subject, or the one with this id. */
  facts(o: { id?: number; kind?: FactKind; subject?: string; author?: Fact['author']; includeClosed?: boolean; limit?: number } = {}): Fact[] {
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (!o.includeClosed) where.push('valid_to IS NULL');
    if (o.id !== undefined) { where.push('id = ?'); args.push(o.id); }
    if (o.kind) { where.push('kind = ?'); args.push(o.kind); }
    if (o.subject) { where.push('subject = ?'); args.push(subjectOf(o.subject)); }
    if (o.author) { where.push('author = ?'); args.push(o.author); }
    const sql = `SELECT * FROM facts ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`;
    return (this.db.prepare(sql).all(...args, Math.min(o.limit ?? 100, 500)) as Row[]).map(factOf);
  }

  // ---- vectors ----

  /** The model and size the stored vectors were made with; a different pair clears every vector so spaces never mix. */
  useEmbedder(model: string, dims: number): boolean {
    const key = `${model}@${dims}`;
    const was = (this.db.prepare(`SELECT value FROM meta WHERE key = 'embedder'`).get() as Row | undefined)?.value;
    if (was === key) return false;
    this.db.exec('BEGIN IMMEDIATE');
    this.db.exec(`UPDATE episodes SET embedding = NULL, embed_tries = 0, embed_after = NULL;
      UPDATE facts SET embedding = NULL, embed_tries = 0, embed_after = NULL WHERE closed IS NOT 'forgotten';`);
    this.db.prepare(`INSERT INTO meta (key, value) VALUES ('embedder', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key);
    this.db.exec('COMMIT');
    return was !== undefined;
  }

  /** Claims up to `n` rows that need a vector (facts first); a claim lapses after EMBED_CLAIM_MS. */
  claimPending(n: number, now = Date.now()): Pending[] {
    const out: Pending[] = [];
    const iso = new Date(now).toISOString();
    const until = new Date(now + EMBED_CLAIM_MS).toISOString();
    for (const table of ['facts', 'episodes'] as const) {
      if (out.length >= n) break;
      const titleCol = table === 'facts' ? 'subject' : 'context';
      const extra = table === 'facts' ? `AND valid_to IS NULL` : '';
      const rows = this.db.prepare(`SELECT id, ${titleCol} AS title, text AS t FROM ${table}
        WHERE embedding IS NULL AND (embed_after IS NULL OR embed_after <= ?) ${extra} ORDER BY id DESC LIMIT ?`).all(iso, n - out.length) as Row[];
      const claim = this.db.prepare(`UPDATE ${table} SET embed_after = ?, embed_tries = embed_tries + 1 WHERE id = ?`);
      for (const r of rows) { claim.run(until, Number(r.id)); out.push({ table, id: Number(r.id), text: String(r.t), title: r.title ? String(r.title) : null }); }
    }
    return out;
  }

  /** Keeps a row's vector; not one of a fact forgotten while its words were with the model. */
  setVector(table: VectorTable, id: number, v: Float32Array): void {
    this.db.prepare(`UPDATE ${table} SET embedding = ?, embed_after = NULL WHERE id = ?${table === 'facts' ? ` AND closed IS NOT 'forgotten'` : ''}`).run(toBlob(v), id);
  }

  /** A failed try backs off 2^tries minutes (a day at most); after EMBED_MAX_TRIES the row stays words-only. */
  failVector(table: VectorTable, id: number, now = Date.now()): void {
    const tries = Number((this.db.prepare(`SELECT embed_tries t FROM ${table} WHERE id = ?`).get(id) as Row | undefined)?.t ?? 0);
    const after = tries >= EMBED_MAX_TRIES ? NEVER : new Date(now + Math.min(2 ** tries * 60_000, 86_400_000)).toISOString();
    this.db.prepare(`UPDATE ${table} SET embed_after = ? WHERE id = ?`).run(after, id);
  }

  /** Counts for the page and the logs. */
  stats(): { episodes: number; facts: number; vectors: number; pending: number; embedder: string | null } {
    const one = (sql: string) => Number((this.db.prepare(sql).get() as Row).n);
    return {
      episodes: one('SELECT count(*) n FROM episodes'),
      facts: one('SELECT count(*) n FROM facts WHERE valid_to IS NULL'),
      vectors: one('SELECT (SELECT count(*) FROM episodes WHERE embedding IS NOT NULL) + (SELECT count(*) FROM facts WHERE embedding IS NOT NULL) n'),
      pending: one(`SELECT (SELECT count(*) FROM episodes WHERE embedding IS NULL AND (embed_after IS NULL OR embed_after < '9999'))
        + (SELECT count(*) FROM facts WHERE embedding IS NULL AND valid_to IS NULL AND (embed_after IS NULL OR embed_after < '9999')) n`),
      embedder: ((this.db.prepare(`SELECT value FROM meta WHERE key = 'embedder'`).get() as Row | undefined)?.value as string) ?? null,
    };
  }
}
