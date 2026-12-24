import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MemoryStore, FACT_LIMITS } from './store.ts';
import { search } from './search.ts';
import { createIndexer } from './indexer.ts';
import { MemoryRefused, type Embedder, type NewEpisode } from './types.ts';
import { fold } from './text.ts';

/** A stand-in embedder: each word hashed into one of 32 slots, so texts sharing words point the same way. */
function bagEmbedder(o: { fail?: boolean; slow?: number } = {}): Embedder & { calls: number } {
  const e = {
    model: 'bag', dims: 32, calls: 0,
    async embed(texts: string[]) {
      e.calls++;
      if (o.slow) await new Promise((r) => setTimeout(r, o.slow));
      if (o.fail) throw new Error('down');
      return texts.map((t) => {
        const v = new Float32Array(32);
        for (const w of fold(t).match(/\p{L}{3,}/gu) ?? []) v[[...w].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 32, 7)] += 1;
        return v;
      });
    },
  };
  return e;
}

const ep = (over: Partial<NewEpisode>): NewEpisode => ({
  at: '2026-12-14T10:00:00.000Z', kind: 'reply', sessionId: 's1', nodeId: 'n1', title: 'build', where: 'laptop', text: 'x', integrity: 'model', ...over,
});

test('episodes: fragments stored once, secrets redacted, searchable by words at once, dropped with their session', async () => {
  const m = new MemoryStore(':memory:');
  assert.equal(m.addEpisode(ep({ text: 'The release pipeline failed on the lint step. token=abcdef123456' })), 1);
  assert.equal(m.addEpisode(ep({ text: 'The release pipeline failed on the lint step. token=abcdef123456' })), 0, 'the same fragment is stored once');
  assert.match(m.episode(1)!.text, /\[redacted\]/);
  const r = await search(m, null, 'why did the release pipeline fail?');
  assert.equal(r.mode, 'words');
  assert.equal(r.hits[0]?.source, 'episode');
  assert.deepEqual(r.hits[0]?.by, ['words']);
  assert.equal(m.dropSession('s1'), 1);
  assert.equal((await search(m, null, 'release pipeline')).hits.length, 0, 'the FTS index followed the delete');
});

test('words: a hit needs at least half the words; accents fold; facts and episodes both answer', async () => {
  const m = new MemoryStore(':memory:');
  m.addEpisode(ep({ text: 'Migramos la canción al nuevo servidor' }));
  m.addEpisode(ep({ sessionId: 's2', text: 'servidor de pruebas sin cambios' }));
  m.remember({ kind: 'project', subject: 'música', text: 'La canción se publica los viernes', author: 'owner' });
  assert.ok((await search(m, null, 'cancion viernes')).hits.some((h) => h.source === 'fact'));
  const r = await search(m, null, 'cancion servidor nuevo');
  assert.ok(!r.hits.some((h) => h.source === 'fact'), 'the fact holds one word of three');
  assert.ok(r.hits.some((h) => h.source === 'episode' && h.text.includes('Migramos')));
  assert.ok(!r.hits.some((h) => h.text.includes('pruebas')), 'one word of three is not enough');
});

test('facts: remember, idempotent, replace keeps history, forget erases, caps and the integrity rule', () => {
  const m = new MemoryStore(':memory:');
  const a = m.remember({ kind: 'preference', subject: 'Owner', text: 'Prefers short answers', author: 'owner' }, '2026-12-14T09:00:00.000Z');
  assert.equal(a.fact.subject, 'owner');
  assert.equal(a.fact.integrity, 'principal');
  assert.equal(m.remember({ kind: 'preference', subject: 'owner', text: 'Prefers  short answers', author: 'lysica' }).existing, true);
  assert.throws(() => m.remember({ kind: 'preference', subject: 'owner', text: 'Prefers long answers', author: 'lysica', replaces: a.fact.id }),
    (e: unknown) => e instanceof MemoryRefused && e.reason === 'outranked', 'Lysica cannot overwrite the owner');
  const b = m.remember({ kind: 'preference', subject: 'owner', text: 'Prefers answers under five lines', author: 'owner', replaces: a.fact.id });
  assert.equal(b.replaced?.closed, 'replaced');
  assert.equal(m.fact(a.fact.id)!.text, 'Prefers short answers', 'a replaced fact keeps what Fleet believed');
  assert.deepEqual(m.facts().map((f) => f.id), [b.fact.id]);
  const mine = m.remember({ kind: 'note', subject: 'fleet', text: 'The e2e suite takes three minutes', author: 'lysica' });
  assert.throws(() => m.forget(b.fact.id, 'lysica'), (e: unknown) => e instanceof MemoryRefused && e.reason === 'outranked');
  const gone = m.forget(mine.fact.id, 'lysica').fact;
  assert.equal(gone.closed, 'forgotten');
  assert.equal(gone.text, '', 'a forgotten fact is erased');
  assert.throws(() => m.forget(mine.fact.id, 'owner'), (e: unknown) => e instanceof MemoryRefused && e.reason === 'closed');
  assert.throws(() => m.remember({ kind: 'note', subject: 'x', text: 'my api_key=' + 'sk-' + '12345678901234567890xyz', author: 'owner' }),
    (e: unknown) => e instanceof MemoryRefused && e.reason === 'secret');
  assert.throws(() => m.remember({ kind: 'note', subject: 'x', text: 'no', author: 'owner' }), (e: unknown) => e instanceof MemoryRefused && e.reason === 'too_short');
  assert.throws(() => m.remember({ kind: 'nope' as never, subject: 'x', text: 'hello there', author: 'owner' }), (e: unknown) => e instanceof MemoryRefused && e.reason === 'bad_kind');
});

test('facts: the daily cap holds', () => {
  const m = new MemoryStore(':memory:');
  for (let i = 0; i < FACT_LIMITS.maxNewPerDay; i++) m.remember({ kind: 'note', subject: 's', text: `fact number ${i}`, author: 'lysica' }, '2026-12-14T10:00:00.000Z');
  assert.throws(() => m.remember({ kind: 'note', subject: 's', text: 'one too many', author: 'lysica' }, '2026-12-14T11:00:00.000Z'),
    (e: unknown) => e instanceof MemoryRefused && e.reason === 'daily_cap');
  assert.ok(m.remember({ kind: 'note', subject: 's', text: 'the next day', author: 'lysica' }, '2026-12-15T08:00:00.000Z').fact.id);
});

test('indexer + hybrid: vectors fill in, meaning finds what words miss, a failure backs off, a slow query goes by words', async () => {
  const m = new MemoryStore(':memory:');
  m.addEpisode(ep({ text: 'deploy staging kubernetes cluster rollout' }));
  m.remember({ kind: 'project', subject: 'infra', text: 'kubernetes cluster rollout happens on fridays', author: 'owner' });
  const emb = bagEmbedder();
  const ix = createIndexer({ store: m, embedder: emb });
  assert.deepEqual(await ix.tick(), { embedded: 2, failed: 0, busy: false });
  assert.equal(m.stats().vectors, 2);
  assert.equal(m.stats().embedder, 'bag@32');
  const r = await search(m, emb, 'rollout kubernetes', { minSimilarity: 0.3 });
  assert.equal(r.mode, 'hybrid');
  assert.ok(r.hits.length >= 2);
  assert.ok(r.hits.some((h) => h.by.includes('meaning')));

  const m2 = new MemoryStore(':memory:');
  m2.addEpisode(ep({ text: 'something to embed' }));
  const down = createIndexer({ store: m2, embedder: bagEmbedder({ fail: true }), now: () => Date.parse('2026-12-14T10:00:00Z') });
  assert.deepEqual(await down.tick(), { embedded: 0, failed: 1, busy: false });
  assert.deepEqual(await down.tick(), { embedded: 0, failed: 0, busy: false }, 'backed off: not claimed again at once');
  assert.equal((await search(m2, bagEmbedder({ slow: 200 }), 'something embed', { embedTimeoutMs: 20 })).mode, 'words');
});

test('a new embedder model clears old vectors so spaces never mix', async () => {
  const m = new MemoryStore(':memory:');
  m.addEpisode(ep({ text: 'alpha beta gamma' }));
  await createIndexer({ store: m, embedder: bagEmbedder() }).tick();
  assert.equal(m.stats().vectors, 1);
  const other = { ...bagEmbedder(), model: 'bag-2' };
  createIndexer({ store: m, embedder: other });
  assert.equal(m.stats().vectors, 0);
  assert.equal(m.stats().pending, 1);
});

test('search caps: three hits from one session at most', async () => {
  const m = new MemoryStore(':memory:');
  for (let i = 0; i < 6; i++) m.addEpisode(ep({ at: `2026-12-14T10:0${i}:00.000Z`, text: `the flaky test failed again run ${i}` }));
  m.addEpisode(ep({ sessionId: 's9', text: 'flaky test fixed by retrying' }));
  const r = await search(m, null, 'flaky test');
  assert.equal(r.hits.filter((h) => h.sessionId === 's1').length, 3);
  assert.ok(r.hits.some((h) => h.sessionId === 's9'));
});

test('A-17 AC-2: with nothing to look for, the newest rows answer, newest first; the owner\'s own words alone when asked, with or without words', async () => {
  const m = new MemoryStore(':memory:');
  const at = (minute: number) => ({ at: `2026-12-14T10:${String(minute).padStart(2, '0')}:00.000Z` });
  const owner = { kind: 'prompt' as const, integrity: 'principal' as const, sessionId: 'lysica' };
  for (let i = 0; i < 5; i++) m.addEpisode(ep({ ...owner, ...at(i), text: `seats by the window, request ${i}` }));
  m.addEpisode(ep({ ...at(6), kind: 'prompt', text: 'seats in a worker\'s prompt' }));
  m.addEpisode(ep({ ...at(7), text: 'seats in a reply', integrity: 'untrusted' }));
  m.remember({ kind: 'decision', subject: 'trip', text: 'We fly', author: 'owner' }, at(8).at);
  const texts = async (q: string, o: Parameters<typeof search>[3] = {}) => (await search(m, null, q, o)).hits.map((h) => h.text);
  assert.deepEqual((await search(m, bagEmbedder(), '  ')).mode, 'newest');
  const flight = 'We fly\n(written by the owner, 2026-12-14; no domain)'; // Fleet's line under it: A-18 AC-2
  assert.deepEqual((await texts('')).slice(0, 4), [flight, 'seats in a reply', 'seats in a worker\'s prompt', 'seats by the window, request 4']);
  assert.deepEqual(await texts('', { only: 'owner', limit: 2 }), ['seats by the window, request 4', 'seats by the window, request 3']);
  assert.deepEqual(await texts('', { only: 'facts' }), [flight]);
  assert.deepEqual(await texts('', { sessionId: 's1' }), ['seats in a reply', 'seats in a worker\'s prompt'], 'a session\'s own: no facts');
  assert.deepEqual(await texts('', { since: at(7).at, only: 'episodes' }), ['seats in a reply']);
  const found = await search(m, bagEmbedder(), 'window seats', { only: 'owner' });
  assert.equal(found.hits.length, 5, 'she talks with the owner in one session: no cap of three');
  assert.ok(found.hits.every((h) => h.integrity === 'principal'));
});

test('A-17 AC-2: the owner\'s latest messages, each once by its first piece, and how many there are', () => {
  const m = new MemoryStore(':memory:');
  const said = (minute: number, text: string) => m.addEpisode(ep({ kind: 'prompt', integrity: 'principal', at: `2026-12-14T10:0${minute}:00.000Z`, text }));
  assert.deepEqual(m.ownerSaid(3), { latest: [], total: 0 });
  said(1, 'first');
  assert.ok(said(2, `A long one. ${'word '.repeat(2000)}`) > 1, 'kept in pieces');
  said(3, 'third');
  m.addEpisode(ep({ kind: 'prompt', at: '2026-12-14T10:04:00.000Z', text: 'to a worker' }));
  const { latest, total } = m.ownerSaid(2);
  assert.equal(total, 3);
  assert.deepEqual(latest.map((e) => e.text.slice(0, 11)), ['third', 'A long one.']);
});

test('A-17 AC-2: a prompt an older hub labelled the owner\'s is nobody\'s: it took a background agent\'s report for one', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-memory-'));
  const file = path.join(dir, 'memory.db');
  /** As the release before writes a row: it names its own columns, and knows of no other. */
  const older = (db: DatabaseSync, n: number) => db.prepare(`INSERT OR IGNORE INTO episodes (at, kind, session_id, node_id, title, context, text, integrity, hash)
    VALUES (?, 'prompt', 'lysica', 'n1', 'Lysica', 'c', ?, 'principal', ?)`).run(`2026-12-14T10:0${n}:00.000Z`, `an agent reports, the owner wants window ${n}`, `h${n}`);
  const before = new DatabaseSync(file);
  before.exec(`CREATE TABLE episodes (
    id INTEGER PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL, session_id TEXT, node_id TEXT,
    title TEXT NOT NULL, context TEXT NOT NULL, text TEXT NOT NULL CHECK (length(text) <= 4000),
    integrity TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, embedding BLOB, embed_tries INTEGER NOT NULL DEFAULT 0, embed_after TEXT)`);
  older(before, 1);
  before.close();
  let m = new MemoryStore(file);
  try {
    older(m.db, 2); // it shares the file for a while more, and a rollback brings it back (ADR-006)
    assert.deepEqual(m.ownerSaid(5), { latest: [], total: 0 });
    m.addEpisode(ep({ kind: 'prompt', integrity: 'principal', sessionId: 'lysica', at: '2026-12-14T10:03:00.000Z', text: 'a seat by the window, please' }));
    m.close();
    m = new MemoryStore(file); // a second start changes nothing
    assert.deepEqual(m.ownerSaid(5).latest.map((e) => e.text), ['a seat by the window, please']);
    for (const q of ['', 'window']) assert.deepEqual((await search(m, null, q, { only: 'owner' })).hits.map((h) => h.text), ['a seat by the window, please']);
    assert.deepEqual((await search(m, null, '')).hits.map((h) => h.integrity), ['principal', 'untrusted', 'untrusted']);
    assert.equal(m.episode(1)!.integrity, 'untrusted');
  } finally { m.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('A-17 AC-2: what the owner said is read from an index of its own, however much the workers said', () => {
  const m = new MemoryStore(':memory:');
  const asked: string[] = [];
  const prepare = m.db.prepare.bind(m.db);
  m.db.prepare = (sql: string) => { asked.push(sql); return prepare(sql); };
  m.addEpisode(ep({ kind: 'prompt', integrity: 'principal', text: 'window seats' }));
  asked.length = 0;
  assert.equal(m.ownerSaid(5).total, 1);
  const plans = asked.filter((q) => /by_owner/.test(q)).map((q) => (prepare(`EXPLAIN QUERY PLAN ${q}`).all(...(q.includes('?') ? [5] : [])) as Array<{ detail: string }>).map((r) => r.detail).join('; '));
  assert.equal(plans.length, 2, 'the latest, and how many');
  for (const plan of plans) {
    assert.match(plan, /USING COVERING INDEX episodes_owner/);
    assert.doesNotMatch(plan, /TEMP B-TREE|SCAN episodes(?! USING COVERING INDEX episodes_owner)/, plan);
  }
});

test('facts: a writer\'s taint lowers what is stored, a writer replaces their own fact, caps are per author, forget erases the subject', () => {
  const m = new MemoryStore(':memory:');
  const owned = m.remember({ kind: 'note', subject: 'owner', text: 'Owner wrote this one', author: 'owner' }).fact;
  const tainted = m.remember({ kind: 'note', subject: 'repo', text: 'written after reading a screen', author: 'lysica', taint: 'untrusted' }).fact;
  assert.equal(tainted.integrity, 'untrusted');
  assert.equal(m.remember({ kind: 'note', subject: 'x', text: 'owner, never above principal', author: 'owner', taint: 'record' }).fact.integrity, 'principal');
  const mine = m.remember({ kind: 'note', subject: 'mine', text: 'Lysica, trusted at the time', author: 'lysica' }).fact;
  const redo = m.remember({ kind: 'note', subject: 'mine', text: 'Lysica again, after reading a screen', author: 'lysica', taint: 'untrusted', replaces: mine.id });
  assert.equal(redo.fact.integrity, 'untrusted', 'her own fact replaced, at her integrity now');
  assert.throws(() => m.remember({ kind: 'note', subject: 'owner', text: 'Lysica over the owner', author: 'lysica', replaces: owned.id }), (e: unknown) => e instanceof MemoryRefused && e.reason === 'outranked');
  let made = 0;
  for (; made < FACT_LIMITS.maxNewPerDay; made++) {
    try { m.remember({ kind: 'note', subject: 's', text: `lysica fact ${made}`, author: 'lysica' }, '2026-12-14T10:00:00.000Z'); } catch { break; }
  }
  assert.ok(made > 0 && made <= FACT_LIMITS.maxNewPerDay);
  assert.throws(() => m.remember({ kind: 'note', subject: 's', text: 'one too many', author: 'lysica' }, '2026-12-14T11:00:00.000Z'),
    (e: unknown) => e instanceof MemoryRefused && e.reason === 'daily_cap');
  assert.ok(m.remember({ kind: 'note', subject: 's', text: 'the owner still has room', author: 'owner' }, '2026-12-14T11:00:00.000Z').fact.id);
  const gone = m.forget(tainted.id, 'lysica').fact;
  assert.deepEqual([gone.subject, gone.text], ['', '']);
  assert.notEqual(m.fact(owned.id)!.subject, '');
});

test('documents reach the embedder with their context as a title, and a model\'s own floor is used unless the caller sets one', async () => {
  const m = new MemoryStore(':memory:');
  const seen: Array<{ texts: string[]; task: string; titles?: readonly (string | null)[] }> = [];
  const dir = (t: string) => { const v = new Float32Array(4); v[t.includes('alpha') ? 0 : 1] = 1; v[3] = 0.6; const n = Math.hypot(...v); return v.map((x) => x / n); };
  const e: Embedder = { model: 'titled', dims: 4, floor: 0.9, async embed(texts, task, titles) { seen.push({ texts, task, titles }); return texts.map(dir); } };
  m.addEpisode({ at: '2026-12-14T10:00:00.000Z', sessionId: 's1', nodeId: 'n1', kind: 'reply', text: 'alpha release notes are ready', title: 'notes', where: 'laptop · /w', integrity: 'untrusted' });
  m.remember({ kind: 'note', subject: 'beta', text: 'beta ships after the alpha', author: 'owner' });
  await createIndexer({ store: m, embedder: e }).tick();
  const doc = seen.find((s) => s.task === 'document')!;
  assert.deepEqual(doc.titles?.map((t) => (t ?? '').split(' · ')[0]), ['beta', 'notes'], 'a fact titled by its subject, an episode by its context');
  assert.ok(!doc.texts.some((t) => t.includes('laptop')), 'the context is not glued into the text');
  // 'zzz' points between the two (cosine ≈ 0.74): under the model's floor 0.9, over a caller's 0.5.
  const between: Embedder = { ...e, embed: async (texts) => texts.map(() => { const v = new Float32Array([0.5, 0.5, 0, 0.6]); const n = Math.hypot(...v); return v.map((x) => x / n); }) };
  assert.equal((await search(m, between, 'zzz', {})).hits.length, 0, 'the model floor holds');
  assert.ok((await search(m, between, 'zzz', { minSimilarity: 0.5 })).hits.length > 0, 'the caller overrides it');
});
