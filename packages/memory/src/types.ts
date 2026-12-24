// The words of Fleet's memory: episodes (what sessions were told and answered, immutable), facts (what the owner or
// Lysica decided is worth keeping, bi-temporal: replaced or forgotten, never edited in place), integrity (the same
// lattice as @fleet/harness, `untrusted < model < principal < record`), a search hit, the embedder port and refusals.

/** Who stands behind a text, lowest first. A fact is replaced or forgotten only by someone at least as trusted. */
export const INTEGRITY = ['untrusted', 'model', 'principal', 'record'] as const;
export type Integrity = (typeof INTEGRITY)[number];
export const atLeast = (a: Integrity, b: Integrity): boolean => INTEGRITY.indexOf(a) >= INTEGRITY.indexOf(b);
/** The less trusted of two. */
export const lower = (a: Integrity, b: Integrity): Integrity => (atLeast(a, b) ? b : a);

/** What an episode is: a prompt a session took, a session's reply, a supervisor suggestion, a note. */
export const EPISODE_KINDS = ['prompt', 'reply', 'suggestion', 'note'] as const;
export type EpisodeKind = (typeof EPISODE_KINDS)[number];
/**
 * Which episodes are the owner's own words to Lysica, in SQL. `by_owner` is written with a `principal` prompt, whose
 * writer says the owner sent it. A hub from before the column labelled every prompt she took so, a background agent's
 * report too, and left it empty: `trustOfRow`.
 */
export const OWNER_SAID = 'by_owner = 1';
/** An episode's label as read: a `principal` prompt nobody vouched for is `untrusted`. */
export const trustOfRow = (r: Record<string, unknown>): Integrity => (r.kind === 'prompt' && r.integrity === 'principal' && r.by_owner !== 1 ? 'untrusted' : r.integrity as Integrity);

/** What a fact is about. Procedure (how the owner wants things done) is for short rules; long ones belong in git. */
export const FACT_KINDS = ['preference', 'project', 'person', 'procedure', 'decision', 'note'] as const;
export type FactKind = (typeof FACT_KINDS)[number];

/** Who wrote a fact: the owner (from the page) or Lysica (through her tools). */
export type Author = 'owner' | 'lysica';
export const integrityOf = (a: Author): Integrity => (a === 'owner' ? 'principal' : 'model');

/** Where a note comes from (A-18, `source.ts`): the owner, one of Fleet's records by its id, or a web address. */
export type Source = { kind: 'owner' } | { kind: 'session' | 'task' | 'workstream'; id: string } | { kind: 'web'; address: string };
/** The way a note came whose writer named no source: the owner's page, or Lysica's tool. */
export type NoSource = 'page' | 'lysica';

export interface NewEpisode {
  at: string;
  kind: EpisodeKind;
  sessionId: string | null;
  nodeId: string | null;
  /** What the source is called (a session's name). */
  title: string;
  /** Where it happened (a node and a folder), for the context line. */
  where: string | null;
  text: string;
  integrity: Integrity;
  /** The owner's domain its session is in (ADR-021); none when absent or null. */
  domain?: string | null;
}

export interface Episode {
  id: number;
  at: string;
  kind: EpisodeKind;
  sessionId: string | null;
  nodeId: string | null;
  title: string;
  context: string;
  text: string;
  integrity: Integrity;
}

export interface Fact {
  id: number;
  kind: FactKind;
  /** A short handle: a project, a person, a tool («fleet», «release», «owner»). */
  subject: string;
  text: string;
  author: Author;
  integrity: Integrity;
  /** When it became what Fleet believes (recorded time; Fleet does not model a separate valid time yet). */
  validFrom: string;
  /** When it stopped being: replaced by a newer fact or forgotten. Null while it stands. */
  validTo: string | null;
  closed: null | 'replaced' | 'forgotten';
  replacedBy: number | null;
  /** Where it comes from (`sourceText`); `page` or `lysica`, the way it came, when its writer named none. Null once forgotten. */
  source: string | null;
  /** The words it rests on, as its writer quoted them. */
  quote: string | null;
  /** The day (UTC) those words were said, when Fleet recorded them; else the day the note was kept. */
  day: string;
  /** The owner's domain it was kept from: its session's, or that of the fact it replaced when it names none. Null: none. */
  domain: string | null;
  /** The owner marked it as true in every domain. */
  general: boolean;
}

export interface NewFact {
  kind: FactKind;
  subject: string;
  text: string;
  author: Author;
  /** Where it comes from (`readSource`), or the way it came when its writer named no source. */
  source?: Source | NoSource | null;
  /** The words it rests on, as they were said: with a source, and at most `QUOTE_MAX` characters. */
  quote?: string | null;
  /** The session its source is, or whose work it was (a task's), as the hub knows it: the note is filed in its domain, and moves with it. */
  session?: { id: string; domain: string | null } | null;
  /** The id of a standing fact this one replaces. */
  replaces?: number | null;
  /**
   * How far what drove the writer can be trusted (a supervisor's conversation, RFC 002 §2): the fact is stored at the
   * lower of this and its author's integrity, so a fact written after reading untrusted text stays untrusted.
   */
  taint?: Integrity;
}

export interface Hit {
  source: 'episode' | 'fact';
  id: number;
  at: string;
  kind: string;
  title: string;
  context: string;
  /**
   * The text, cut to at most `SNIPPET` characters around the words looked for. A fact's is its words, a line break, and Fleet's
   * line: where it comes from, its day, its domain, and what it replaced (`provenance`).
   */
  text: string;
  /** Of the least trusted words in `text`. */
  integrity: Integrity;
  sessionId: string | null;
  /** The fused score (RRF); only its order means anything (0 for the newest rows, which are ordered by time). */
  score: number;
  /** Which sides found it; neither for the newest rows. */
  by: Array<'words' | 'meaning'>;
}

export interface SearchResult {
  /**
   * `hybrid` when the query had a vector; `words` when there is no embedder, it failed or it was too slow; `newest` when
   * nothing was asked for: the latest rows, newest first.
   */
  mode: 'hybrid' | 'words' | 'newest';
  hits: Hit[];
}

/**
 * The port to an embedding model: Gemini on the owner's key, a local model, or a stub in tests. It may throw; the
 * memory never lets that reach a caller (a failure means words only).
 */
export interface Embedder {
  readonly model: string;
  readonly dims: number;
  /**
   * One vector per text. A document may carry a title (an episode's context line, a fact's subject), which a model
   * that knows titles reads as such (contextual retrieval) instead of as part of the text.
   */
  embed(texts: string[], task: 'document' | 'query', titles?: readonly (string | null)[]): Promise<Float32Array[]>;
  /** The cosine floor this model was calibrated for, when it knows one; search uses it unless told otherwise. */
  readonly floor?: number;
}

export const REFUSALS = ['too_short', 'too_long', 'secret', 'cap', 'daily_cap', 'unknown_fact', 'closed', 'outranked', 'bad_kind', 'bad_source', 'not_recorded'] as const;
export type Refusal = (typeof REFUSALS)[number];

/** A write the memory will not make, with a closed reason and a sentence for the caller. */
export class MemoryRefused extends Error {
  constructor(readonly reason: Refusal, message: string) { super(message); this.name = 'MemoryRefused'; }
}
