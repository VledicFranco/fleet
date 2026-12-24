// A-18, the store's part: what a note keeps of where it comes from, whose words it may quote, the domain in every query, what
// moves with a session, and what is erased with a note; also beside the release before this one, on the same file. That release
// knows nothing of the new columns, so its statements stand here as it writes them (34c41cb9, store.ts and search.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createIndexer, MemoryRefused, MemoryStore, readSource, search, type Embedder, type NewEpisode, type Source } from './index.ts';
import type { NewFact, Refusal } from './types.ts';
import { fragments } from './text.ts';

const DAY = '2026-12-20T09:00:00.000Z';
const owner: Source = { kind: 'owner' };
const session = (id = 's1'): Source => ({ kind: 'session', id });
/** What the owner told Lysica. */
const told = (text: string, at = '2026-10-16T08:00:00.000Z'): NewEpisode => ({ at, kind: 'prompt', sessionId: 'l1', nodeId: 'n1', title: 'Lysica', where: 'laptop', text, integrity: 'principal' });
/** What a worker answered. */
const answered = (text: string, over: Partial<NewEpisode> = {}): NewEpisode => ({ at: '2026-11-02T08:00:00.000Z', kind: 'reply', sessionId: 's1', nodeId: 'n1', title: 'oven', where: 'laptop', text, integrity: 'untrusted', ...over });
const hers = (text: string, over: Partial<NewFact> = {}): NewFact => ({ kind: 'note', subject: 'deploys', text, author: 'lysica', ...over });
const refusal = (reason: Refusal, says?: RegExp) => (e: unknown) => e instanceof MemoryRefused && e.reason === reason && (!says || says.test(e.message));

test('A-18 AC-1: a note keeps where it comes from, the words it rests on and the day they were said', () => {
  const m = new MemoryStore(':memory:');
  m.addEpisode(told('Deploys only on Wednesdays from now on, please.'));
  m.addEpisode(answered('The oven API answers on port 8081.'));
  const kept = (f: NewFact) => { const { source, quote, day } = m.remember(f, DAY).fact; return [source, quote, day]; };
  assert.deepEqual(kept(hers('Deploys go out on Wednesdays', { source: owner, quote: 'only on  Wednesdays' })), ['owner', 'only on Wednesdays', '2026-10-16'], 'the day it was said, not the day it was kept');
  assert.deepEqual(kept(hers('The oven API is on 8081', { source: session(), session: { id: 's1', domain: null }, quote: 'answers on port 8081' })), ['session:s1', 'answers on port 8081', '2026-11-02']);
  assert.deepEqual(kept(hers('The oven task found the port', { source: readSource('task:12'), session: { id: 's1', domain: null }, quote: 'on port 8081' })), ['task:12', 'on port 8081', '2026-11-02'], 'a task\'s words were said in its session');
  assert.deepEqual(kept(hers('The move to the new oven is done', { source: readSource(' workstream:7 '), quote: 'Everything runs on the new oven' })), ['workstream:7', 'Everything runs on the new oven', '2026-12-20'], 'words Fleet did not record: the day it was kept');
  assert.deepEqual(kept(hers('Rye needs a hotter oven', { source: readSource('https://example.com/rye?q=1#heat') })), ['https://example.com/rye?q=1#heat', null, '2026-12-20']);
  assert.deepEqual(kept(hers('She prefers small batches', { source: 'lysica' })), ['lysica', null, '2026-12-20'], 'none named: kept as before');
  assert.deepEqual(kept(hers('The owner likes rye', { source: 'page', author: 'owner' })), ['page', null, '2026-12-20']);
});

test('A-18 AC-1: a source has five forms, a quote 300 characters, and neither holds a secret', () => {
  for (const no of ['', 'me', 'Owner said', 'session:', 'session:a b', 'task:0', 'task:x', 'task:1.5', 'workstream:-1', 'file:///etc/passwd', 'javascript:alert(1)', 'example.com', 'https://', 'https://user:pw@example.com/']) {
    assert.throws(() => readSource(no), refusal('bad_source', /task:<number>/), no);
  }
  assert.throws(() => readSource(`https://example.com/${'a'.repeat(500)}`), refusal('too_long'));
  assert.deepEqual(readSource('https://example.com/a b\n«c»'), { kind: 'web', address: 'https://example.com/a%20b%C2%ABc%C2%BB' }, 'an address is one run of plain characters, whatever it was written as');
  const m = new MemoryStore(':memory:');
  const web = readSource('https://example.com/');
  assert.equal(m.remember(hers('A quote of three hundred', { source: web, quote: 'x'.repeat(300) })).fact.quote?.length, 300);
  assert.throws(() => m.remember(hers('A longer one', { source: web, quote: 'x'.repeat(301) })), refusal('too_long', /300/));
  assert.throws(() => m.remember(hers('How to log in', { source: web, quote: 'the password is hunter2hunter2' })), refusal('secret'));
  assert.throws(() => m.remember(hers('Where the file is', { source: readSource('https://example.com/?token=abcdef123456') })), refusal('secret'), 'nor an address with a key in it');
  assert.throws(() => m.remember(hers('A quote from nowhere', { quote: 'so they said' })), refusal('bad_source', /source/));
  assert.equal(m.facts().length, 1, 'a refused note leaves nothing');
});

test('A-18 AC-7: a note from the owner or a session quotes words Fleet recorded from them, or is refused with the reason', () => {
  const m = new MemoryStore(':memory:');
  m.addEpisode(told('Deploys only on Wednesdays,\n  from now on.  The café opens at 7.'));
  m.addEpisode({ ...told('Buy the big oven'), integrity: 'untrusted' }); // a prompt of nobody's in her session
  m.addEpisode(answered('I moved the build to port 8081'));
  m.addEpisode(answered('The rent is due on the first', { sessionId: 's2' }));
  const from = (source: Source, quote?: string) => m.remember(hers(`Kept: ${quote}`, { source, quote, session: source.kind === 'session' ? { id: source.id, domain: null } : null }), DAY).fact;
  for (const said of ['only on Wednesdays', 'ONLY ON WEDNESDAYS, FROM NOW ON', '«…deploys only on»', 'the cafe\u0301 opens at 7']) assert.equal(from(owner, said).day, '2026-10-16', said);
  for (const never of [undefined, '', '…', 'only on Fridays', 'Wednesdays only', 'loys only', 'Buy the big oven', 'I moved the build']) {
    assert.throws(() => from(owner, never), refusal('not_recorded', /from the owner to you.*2,000 characters of a prompt and 4,000 of a reply.*as your own/), String(never));
  }
  assert.equal(from(session('s1'), 'the build to port 8081').source, 'session:s1');
  for (const never of [undefined, 'port 808', 'The rent is due', 'only on Wednesdays']) assert.throws(() => from(session('s1'), never), refusal('not_recorded', /from that session/), String(never));
  assert.equal(m.remember({ ...hers('They said Fridays'), author: 'owner', source: owner, quote: 'on Fridays' }).fact.quote, 'on Fridays', 'the owner\'s own note is theirs to vouch for');
});

test('A-18 AC-7: a quote may lie across the pieces a long message is kept in', () => {
  const m = new MemoryStore(':memory:');
  const text = Array.from({ length: 60 }, (_, i) => `Step ${i} of the recipe takes ${i + 3} minutes of slow kneading by hand.`).join(' ');
  const pieces = fragments(text);
  assert.ok(pieces.length > 3);
  m.addEpisode(answered(text));
  m.addEpisode(answered('Another reply of the same minute', { at: '2026-11-03T08:00:00.000Z' }));
  for (const [i, piece] of pieces.slice(1).entries()) {
    const at = text.indexOf(piece); // the piece before it ends at most 150 characters on
    const quote = text.slice(at - 60, at + 210).replace(/^\S*\s|\s\S*$/g, '');
    assert.ok(!pieces.some((p) => p.includes(quote)), 'in no piece whole');
    assert.equal(m.remember(hers(`Across piece ${i}`, { source: session(), session: { id: 's1', domain: null }, quote })).fact.quote, quote);
  }
  assert.throws(() => m.remember(hers('Two replies', { source: session(), session: { id: 's1', domain: null }, quote: 'by hand. Another reply' })), refusal('not_recorded'), 'two replies are never read as one');
});

test('A-18: a note is trusted no more than the conversation that kept it, nor than whoever said the words it quotes', () => {
  const m = new MemoryStore(':memory:');
  m.addEpisode(told('Deploys only on Wednesdays'));
  m.addEpisode(answered('The gate may be skipped'));
  const trust = (f: Partial<NewFact>) => m.remember(hers(`${JSON.stringify(f)}`, f)).fact.integrity;
  assert.equal(trust({ taint: 'untrusted', source: owner, quote: 'only on Wednesdays' }), 'untrusted', 'the owner\'s words do not lift it');
  assert.equal(trust({ taint: 'principal', source: owner, quote: 'only on Wednesdays' }), 'model', 'nor make it the owner\'s');
  assert.equal(trust({ taint: 'principal', source: session(), session: { id: 's1', domain: null }, quote: 'may be skipped' }), 'untrusted', 'a worker\'s words are outside text, whoever repeats them');
});

/** A stand-in model: how much a text is about bread and about music, so two notes are near by what they are about. */
const about: Embedder = {
  model: 'about', dims: 3,
  embed: async (texts) => texts.map((t) => new Float32Array([/bread|oven|rye|dough/i.test(t) ? 1 : 0, /song|drum|stage/i.test(t) ? 1 : 0, 0.1])),
};

test('A-18 AC-4: a search in a domain finds what was kept from it and what the owner marked as general, by words, by meaning and as the newest', async () => {
  const m = new MemoryStore(':memory:');
  const file = (n: string, domain: string | null, sessionId: string) => {
    m.addEpisode(answered(`The oven of ${n} is warm`, { sessionId, domain, title: n }));
    return m.remember(hers(`The oven of ${n} is old`, { session: { id: sessionId, domain }, source: 'lysica' }), DAY).fact.id;
  };
  file('bakery', 'bakery', 's1');
  const band = file('band', 'band', 's2');
  const none = file('nobody', null, 's3');
  await createIndexer({ store: m, embedder: about }).tick();
  const found = async (domain: string | undefined, q: string, embedder: Embedder | null, only?: 'facts' | 'episodes' | 'owner') => {
    const r = await search(m, embedder, q, { domain, only, limit: 25 });
    return [r.mode, r.hits.map((h) => /of (\w+)/.exec(h.text)![1]).sort().join(' ')];
  };
  for (const [q, embedder, mode] of [['oven', null, 'words'], ['rye', about, 'hybrid'], ['', null, 'newest']] as const) {
    m.markGeneral(none, false);
    assert.deepEqual(await found('bakery', q, embedder), [mode, 'bakery bakery'], `${mode}: what has no domain is not found either`);
    assert.deepEqual(await found(undefined, q, embedder), [mode, 'bakery bakery band band nobody nobody'], `${mode}: without a domain, everything`);
    m.markGeneral(none, true);
    assert.deepEqual(await found('bakery', q, embedder), [mode, 'bakery bakery nobody'], `${mode}: the note marked general, not what its session said`);
    assert.deepEqual(await found('band', q, embedder, 'facts'), [mode, 'band nobody']);
    assert.deepEqual(await found('band', q, embedder, 'episodes'), [mode, 'band']);
    assert.deepEqual(await found('nowhere', q, embedder, 'episodes'), [mode, '']);
  }
  m.markGeneral(band, true);
  assert.equal(m.fact(band)?.domain, 'band', 'general is a mark of its own: the note stays in its domain');
  m.forget(band, 'owner');
  assert.throws(() => m.markGeneral(band, true), refusal('closed'));
  assert.throws(() => m.markGeneral(999, true), refusal('unknown_fact'));
});

test('A-18 AC-4: the domain is asked for before anything is ranked: a hundred better rows of another hide none', async () => {
  const m = new MemoryStore(':memory:');
  for (let i = 0; i < 100; i++) m.addEpisode(answered(`oven oven oven ${i}`, { sessionId: `b${i}`, domain: 'band' }));
  m.addEpisode(answered('Among many other things that were said that day, somebody touched the oven once', { domain: 'bakery', at: '2026-01-02T08:00:00.000Z' }));
  const indexer = createIndexer({ store: m, embedder: about, batch: 100 });
  while ((await indexer.tick()).embedded);
  for (const [q, e] of [['oven', null], ['rye', about], ['', null]] as const) assert.equal((await search(m, e, q, { domain: 'bakery' })).hits.length, 1, `«${q}»`);
});

test('A-18 AC-5: the same words about the same subject are one note in a domain, and another in the next', async () => {
  const m = new MemoryStore(':memory:');
  const keep = (domain: string | null, id: string) => m.remember(hers('The oven is cleaned on Mondays', { session: { id, domain }, source: 'lysica' }));
  const first = keep('bakery', 's1');
  assert.equal(keep('bakery', 's2').fact.id, first.fact.id);
  const next = keep('band', 's3');
  assert.deepEqual([next.existing, next.fact.domain], [false, 'band']);
  assert.equal(keep(null, 's4').existing, false);
  assert.deepEqual((await search(m, null, 'oven', { domain: 'band' })).hits.map((h) => h.id), [next.fact.id]);
});

test('A-18 AC-6: what is kept from a session moves with it, and nothing else does', () => {
  const m = new MemoryStore(':memory:');
  for (const s of ['s1', 's2']) {
    m.addEpisode(answered(`${s} says hello`, { sessionId: s, domain: 'bakery' }));
    m.remember(hers(`${s} greets`, { session: { id: s, domain: 'bakery' }, source: 'lysica' }));
  }
  m.remember(hers('Nobody greets', { source: 'lysica' }));
  assert.equal(m.moveSession('s1', 'band'), 2);
  assert.equal(m.moveSession('s1', 'band'), 0, 'already there');
  assert.deepEqual(m.facts().map((f) => [f.text, f.domain]), [['Nobody greets', null], ['s2 greets', 'bakery'], ['s1 greets', 'band']]);
  assert.deepEqual([m.sessionDomain('s1'), m.sessionDomain('s2'), m.sessionDomain('s9')], ['band', 'bakery', undefined]);
  m.moveSession('s1', null);
  assert.deepEqual([m.sessionDomain('s1'), m.facts().at(-1)!.domain], [null, null], 'into none');
  m.moveSession('s1', 'band');
  m.addEpisode(answered('written without one', { sessionId: 's1', at: '2026-12-01T08:00:00.000Z' }));
  assert.equal(m.sessionDomain('s1'), 'band', 'the release before this one writes no domain: what is there counts');
});

/** Every column of a note as the file has it. */
const row = (db: DatabaseSync, id: number) => ({ ...(db.prepare('SELECT * FROM facts WHERE id = ?').get(id) as Record<string, unknown>) });
const NEW_COLUMNS = ['source', 'quote', 'day', 'domain', 'general', 'session_id'];
/** The release before this one, by the statements it sends: it names its own columns and reads whole rows. */
function before(db: DatabaseSync) {
  return {
    remember: (subject: string, text: string, at = DAY) => Number(db.prepare('INSERT INTO facts (kind, subject, text, author, integrity, valid_from, source) VALUES (?, ?, ?, ?, ?, ?, ?)').run('note', subject, text, 'lysica', 'model', at, 'lysica').lastInsertRowid),
    replace(id: number, subject: string, text: string) { const n = this.remember(subject, text); db.prepare("UPDATE facts SET valid_to = ?, closed = 'replaced', replaced_by = ? WHERE id = ?").run(DAY, n, id); return n; },
    forget: (id: number) => db.prepare("UPDATE facts SET valid_to = ?, closed = 'forgotten', subject = '', text = '', embedding = NULL, embed_after = ? WHERE id = ?").run(DAY, '9999-12-31T00:00:00.000Z', id),
    episode: (sessionId: string, text: string) => db.prepare('INSERT OR IGNORE INTO episodes (at, kind, session_id, node_id, title, context, text, integrity, hash, by_owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(DAY, 'reply', sessionId, 'n1', 't', 'c', text, 'untrusted', text, null),
    find: (word: string) => db.prepare('SELECT f.* FROM facts_fts JOIN facts f ON f.id = facts_fts.rowid WHERE facts_fts MATCH ? AND f.valid_to IS NULL ORDER BY bm25(facts_fts, 2.0, 1.0) LIMIT 80').all(`"${word}"*`).map((r) => Number(r.id)),
  };
}
async function onFile(run: (file: string) => void | Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-knowledge-'));
  try { await run(path.join(dir, 'memory.db')); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('A-18 AC-9: a forgotten note loses its quote, its source and its domain with its words, also when the release before this one forgets it', () => onFile((file) => {
  const m = new MemoryStore(file);
  const old = new DatabaseSync(file);
  try {
    m.addEpisode(told('Deploys only on Wednesdays'));
    const keep = (text: string) => m.remember(hers(text, { source: readSource('https://example.com/secret-plan'), quote: 'the plan of the oven', session: { id: 's1', domain: 'bakery' } })).fact.id;
    const [a, b, c] = [keep('First'), keep('Second'), keep('Third')];
    for (const id of [a, b, c]) m.markGeneral(id, true);
    for (const k of NEW_COLUMNS) assert.notEqual(row(m.db, a)[k], null, `${k} was there`);
    m.forget(a, 'lysica');
    before(old).forget(b);
    before(old).replace(c, 'deploys', 'Third, better');
    for (const id of [a, b]) {
      assert.deepEqual(NEW_COLUMNS.map((k) => row(m.db, id)[k]), NEW_COLUMNS.map(() => null));
      const { subject, text, source, quote, domain, general, closed } = m.fact(id)!;
      assert.deepEqual([subject, text, source, quote, domain, general, closed], ['', '', null, null, null, false, 'forgotten']);
    }
    assert.equal(m.fact(c)!.quote, 'the plan of the oven', 'a replaced one keeps what Fleet used to believe');
  } finally { old.close(); m.close(); }
}));

test('A-18 AC-10: beside the release before this one, each finds, replaces and files what the other keeps', () => onFile(async (file) => {
  // Its file first, as it left it: this one adds its columns to it, again at every start.
  const first = new MemoryStore(file);
  first.db.exec('DROP TRIGGER facts_forgotten; DROP INDEX facts_filed; DROP INDEX episodes_filed');
  for (const c of ['quote', 'day', 'domain', 'general', 'session_id']) first.db.exec(`ALTER TABLE facts DROP COLUMN ${c}`);
  first.db.exec('ALTER TABLE episodes DROP COLUMN domain');
  const inherited = before(first.db).remember('oven', 'The oven came with the shop', '2026-08-01T08:00:00.000Z');
  first.close();

  const m = new MemoryStore(file);
  const db = new DatabaseSync(file);
  const old = before(db);
  try {
    new MemoryStore(file).close();
    const theirs = old.remember('oven', 'The oven is new');
    old.episode('s1', 'The oven is warm');
    m.addEpisode(told('The oven stays'));
    const ours = m.remember(hers('The oven stays', { subject: 'oven', source: owner, quote: 'the oven stays' })).fact.id;
    assert.deepEqual((await search(m, null, 'oven', { only: 'facts' })).hits.map((h) => h.id).sort(), [inherited, theirs, ours]);
    assert.deepEqual(old.find('oven').sort(), [inherited, theirs, ours]);
    const { source, quote, day, domain, general } = m.fact(inherited)!;
    assert.deepEqual({ source, quote, day, domain, general }, { source: 'lysica', quote: null, day: '2026-08-01', domain: null, general: false }, 'one from before is read whole');
    const mine = m.remember(hers('The oven is one year old', { subject: 'oven', replaces: theirs })).fact.id;
    const back = old.replace(ours, 'oven', 'The oven goes');
    assert.deepEqual((await search(m, null, 'oven', { only: 'facts' })).hits.map((h) => h.id).sort(), [inherited, mine, back]);
    assert.deepEqual(old.find('oven').sort(), [inherited, mine, back]);
    assert.equal(m.moveSession('s1', 'bakery'), 1, 'and what it recorded is filed when this one serves');
    assert.deepEqual((await search(m, null, 'oven', { domain: 'bakery' })).hits.map((h) => h.source), ['episode']);
  } finally { db.close(); m.close(); }
}));
