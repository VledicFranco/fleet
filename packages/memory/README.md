# @fleet/memory

Fleet's memory, so Lysica and the owner can find what any session was told or answered, on any computer, and keep the
few facts worth keeping. Level 1 ([`architecture.md`](../../docs/standards/architecture.md)), kind adapter: it wraps
one outside thing, a SQLite file through Node's built-in `node:sqlite`, and of Fleet's packages imports only the contract,
`@fleet/protocol`, for the characters that print as nothing (`visible`), one rule with the hub's and the page's. Designed in
[ADR-007](../../docs/decisions/ADR-007-harness-kernel-and-fleet-memory.md) (RFC 002 §3) from CreditComex's memory and transcript search and the state
of the art.

Three layers, kept apart:
- **Episodes** (episodic): what a session took as a prompt and what it answered, cut into ~1,000-character fragments,
  each indexed with a context line (session, place, day). Immutable; secret-shaped text is replaced by `[redacted]`.
- **Facts** (semantic): short statements (≤ 600 characters) about a subject, written by the owner or by Lysica.
  Bi-temporal in the simple form: a fact is never edited; it is *replaced* (closed, kept as what Fleet used to
  believe) or *forgotten* (closed and erased at once).
- **Procedure** stays in git (CLAUDE.md, skills, rules): plain files beat a store for how work is done.

## Interface
`@fleet/memory` (`src/index.ts`):
- `new MemoryStore(file)` (`:memory:` in tests): `addEpisode`, `episode`, `ownerSaid` (the owner's latest messages to Lysica: prompts added as `principal`, read from an index of their own), `dropSession`, `pruneEpisodes`,
  `moveSession` and `moveSessions` (all that is kept from one session, or from each of many, into its domain), `sessionDomain`; `remember`
  (with `replaces`, and a `source`, a `quote` and the `session` it follows), `markGeneral`, `forget`, `fact`, `facts`; `useEmbedder`, `claimPending`, `setVector`, `failVector`; `stats`.
- `search(store, embedder | null, query, options)` → `{ mode: 'hybrid' | 'words' | 'newest', hits }`; `options.only` is one of `ONLY`
  (`facts`, `episodes`, `owner`: what the owner said to Lysica); `options.domain` keeps to one of the owner's domains.
- `readSource(text)` → `Source`: the owner, a session, a task, a workstream or a web address, or a refusal.
- `nearest(store, embedder | null, fact)` → the three standing facts nearest to it, at most.
- `createIndexer({ store, embedder, batch?, now?, log? })` → `{ tick() }`.
- Types and words: `Embedder` (the port), `Episode`, `Fact` (each with its integrity, `untrusted < model < principal <
  record`, the lattice of `@fleet/harness`), `FACT_KINDS`, `MemoryRefused` with its `reason`, `redact`, `holds` (whether a text holds a quote's words), `rrf`, `cosine`.
- For whoever finds records of its own by their words or meaning, by the rules `search` goes by: `fold(text)` (no case, no accents), `words(query)` (what of it is looked for),
  `wordsHeld(text, words)` (how many a text holds) and `vectorOf(embedder | null, text, ms, document?)` (its vector, or null where none came in time; never throws).

## Boundary
Reads and writes one SQLite file the caller names (the hub: `<hub data>/memory.db`). Never reads `~/.claude`, a
transcript or a credential (P-3): it holds only the text the caller hands it, and refuses a fact that looks like a
secret. It never calls a network; vectors come through the `Embedder` port.

## Ports
- `Embedder` (`model`, `dims`, `embed(texts, 'document' | 'query', titles?)`, optional `floor`): the local model
  (`@fleet/embed`) or Gemini in the hub, a stub in tests. A document goes with its title (an episode's context line, a
  fact's subject), which the model reads as a title rather than as text (contextual retrieval); `floor` is the cosine
  floor the model was calibrated for, used unless the caller sets `minSimilarity`. It may throw or hang: the indexer backs the rows off, a search waits `embedTimeoutMs` (3 s) and then answers
  by words alone, saying so in `mode`.
- The clock (`now` arguments), so caps, claims and back-off are tested without waiting.

## Domain
- **Who may change a fact:** a fact carries the integrity of its author (owner → `principal`, Lysica → `model`); it is
  replaced or forgotten only by someone at least as trusted, so Lysica never overwrites or erases what the owner said
  (`outranked`). The same standing text about the same subject is one fact (remembering it again is a no-op, but for one that names the
  standing one in `replaces` and a source: so a fact without a source is given one). A replaced fact can be forgotten too.
- **A forgotten fact takes its older versions along** when they said the same about the same subject, whatever the case (`schema.ts`, a trigger on the
  `chain` they share); `forget` answers with their ids (`also`) and names what is left without its words (`stillKept`): a version that said
  something else, one that stands, the same words kept as another fact, one whose quote holds them or a quote that went with them, compared as a quote is.
- **Where a fact comes from** (A-18): `source.ts` reads the form it is written in; `store.ts` finds the quoted words in what was
  recorded (`text.ts` puts a long message's fragments together again and compares whole words without case or spacing), takes their
  day, and refuses Lysica's fact from the owner or a session when nobody said them. One of hers that quotes a session, a task or a web page is
  `untrusted` (`fromOutside`), whoever said the words in that session; whether a workstream keeps them as outside text is the caller's to say, by `taint` (`holds` compares). An address with a key among its parameters, by their names and for a doubtful name by the value, is refused (`readSource`). Whether a session, a task or a workstream exists, and the domain of
  a session, is the caller's to say; so is who may mark a fact `general`.
- **A hit says it** (`source.ts` `provenance`): under a fact's words, one line with its source, its day, its quote and its domain, and what the
  fact it replaced said, until which day, passing over one that said the same; the hit is as trusted as the less trusted of the two. In a search of one domain the
  words of an old fact kept outside it are left out, and so is the quote of a fact found there only by the owner's mark; and in every search those of one forgotten since.
- **The nearest** (`nearest.ts`): cosine without a floor and BM25 without the half-the-words rule, fused by rank; by words alone when no vector comes in time.
- **Domains** are ids the caller hands in, null for none. A fact's `session_id` (never shown) is the session it moves with. The same
  standing text about the same subject is one fact per domain. A fact that names no session takes the domain and the session of the one it replaces.
- **Two releases on one file:** columns are only added, empty, and one that knows nothing of them goes on reading and writing its
  own; what must hold also for it (an erased fact loses its quote and its source, and takes its older versions along; one that replaces another stays in its domain, and is general only where the
  owner's mark may stay) is a trigger in the file.
- **Caps** (`FACT_LIMITS`): 3–600 characters, subject ≤ 80, 500 standing facts, 60 new a day: a runaway or poisoned
  writer cannot flood what Lysica reads (CreditComex's ADR-044 lesson).
- **Search** (`search.ts`): the words side is FTS5 BM25 (`unicode61 remove_diacritics 2`: accents and case fold),
  keeping a hit only when it holds at least half the query's words (stop and framing words dropped, English and
  Spanish); the meaning side is exact cosine over stored vectors, keeping a match at or above `minSimilarity`
  (0.55 by default; calibrate per model on real queries); the two are fused by reciprocal rank (k = 60) over four lists
  (facts and episodes × words and meaning); at most 8 hits (25 when asked), 3 from one session, 9,000 characters.
  With nothing to look for the newest rows answer, newest first (A-17): «the last thing I told you» holds no word to find.
- **Indexing** (`store.ts` `claimPending`, `indexer.ts`): words are searchable the moment a row lands; a vector follows
  on the next tick. A claim lapses after 2 minutes; a failed batch backs each row off 2^tries minutes (a day at most);
  after 5 tries a row stays words-only. A new embedder model or size clears every vector so two spaces never mix.

## Inside
`types.ts` ← `source.ts`, `text.ts`, `rank.ts` (pure) ← `schema.ts` (tables, FTS5 triggers) ← `store.ts` ← `search.ts` ← `nearest.ts`;
`indexer.ts` ← `index.ts`. Vectors are float32 BLOBs scanned exactly: at Fleet's size (tens of thousands of fragments
at 256 dimensions) that is milliseconds, with no native extension; `sqlite-vec` is the step if it ever is not.

## Verification
`npm --workspace @fleet/memory test`: `text.test.ts` (folding, words, the door's helpers for finding other records, fragments that lose nothing, the secret filter,
also on text made to be slow (the hub gives it what strangers wrote, ADR-020), RRF, cosine, blobs) and `memory.test.ts` (episodes stored once and redacted, the half-the-words rule, facts replaced and
forgotten under the integrity rule and the caps, the indexer filling vectors and backing off, hybrid search finding by
meaning, a slow embedder falling back to words, a model change clearing vectors, the per-session cap); `knowledge.test.ts` (A-18: sources and quotes, what a hit says of them, the nearest facts, the domain in
every query, what moves with a session, what is erased with a fact, and the same file in the hands of the release before); `versions.test.ts` (A-18: what a forget takes along and what it names, whichever release
forgets, what held before a fact given its source, and the owner's mark; both on `knowledge.testkit.ts`). The hub's use is
covered by its own tests. A prompt that a hub from before the `by_owner` column labelled `principal` reads as `untrusted`, in an
older file and while that hub still writes to it.

## Observability
None of its own: it returns values or throws `MemoryRefused` with a closed reason. The indexer reports a failed batch
through the `log` it is given (never the text). The hub audits each fact written or forgotten (`audit.memory.*`) and
shows `stats()`.

## Documentation
[ADR-007](../../docs/decisions/ADR-007-harness-kernel-and-fleet-memory.md) (why these layers and this search), and [`docs/spec.md`](../../docs/spec.md)
«Memory» (routes, variables, MCP tools).
