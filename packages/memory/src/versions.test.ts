// A-18, what becomes of a note's older versions, those it replaced: the words forgotten with the last one are gone from all of
// them, whichever of the two releases on the file forgets it; what said something else stays and is named; a hit never says the
// same words twice; and the owner's mark for every domain stays on exactly the words they marked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { MemoryStore, readSource, search } from './index.ts';
import type { NewFact } from './types.ts';
import { answered, before, DAY, hers, hit, onFile, owner, row, session, told } from './knowledge.testkit.ts';

const NINETY = 'The salary is ninety';
const pay = (text: string, over: Partial<NewFact> = {}): NewFact => hers(text, { subject: 'salary', ...over });
/** Keeps each of these in place of the one before it, all from the owner's words but the first, and returns their ids. */
function chain(m: MemoryStore, ...texts: Array<string | Partial<NewFact>>): number[] {
  m.addEpisode(told('My salary is ninety, as you know'));
  const ids: number[] = [];
  for (const t of texts) {
    const over = typeof t === 'string' ? { text: t } : t;
    ids.push(m.remember({ ...pay(NINETY, { ...(ids.length ? { source: owner, quote: 'salary is ninety', replaces: ids.at(-1) } : { source: 'lysica' }) }), ...over }, DAY).fact.id);
  }
  return ids;
}
/** What still has words, as the file has it. */
const left = (m: MemoryStore) => m.facts({ includeClosed: true }).filter((f) => f.text || f.subject || f.quote || f.source || f.closed !== 'forgotten').map((f) => f.id).sort((a, b) => a - b);
const indexed = (m: MemoryStore, word: string) => m.db.prepare('SELECT rowid FROM facts_fts WHERE facts_fts MATCH ?').all(word).map((r) => Number(r.rowid)).sort((a, b) => a - b);

for (const [who, forget] of [
  ['this release', (m: MemoryStore, _f: string, id: number) => { m.forget(id, 'lysica'); }],
  ['the release before this one', (_m: MemoryStore, file: string, id: number) => { const db = new DatabaseSync(file); try { before(db).forget(id); } finally { db.close(); } }],
] as const) {
  test(`A-18 AC-9: a note forgotten by ${who} takes with it every version it replaced that said the same`, () => onFile(async (file) => {
    const m = new MemoryStore(file);
    try {
      const said = [
        [NINETY, NINETY], [NINETY, NINETY, NINETY], // given a source, and given one again
        [NINETY, 'the SALARY  is\nNinety'], ['Él gana noventa AÑOS', 'él gana noventa años'], // no other words: their case, and the spaces a note is kept without
      ];
      for (const texts of said) {
        const ids = chain(m, ...texts);
        m.setVector('facts', ids[0], new Float32Array([1, 0]));
        forget(m, file, ids.at(-1)!);
        assert.deepEqual(left(m), [], texts.join(' → '));
        for (const id of ids) assert.deepEqual(['subject', 'text', 'embedding', 'source', 'quote', 'day', 'domain', 'general', 'session_id'].map((k) => row(m.db, id)[k] || null), Array(9).fill(null), `${id}`);
      }
      const [first, other, last] = chain(m, NINETY, 'The salary is a hundred', NINETY);
      forget(m, file, last);
      assert.deepEqual([left(m), m.fact(first)!.closed], [[other], 'forgotten'], 'also when another held in between, which stays');
      assert.deepEqual([indexed(m, 'ninety'), indexed(m, 'hundred')], [[], [other]], 'and no word of it is found');
      m.db.exec("INSERT INTO facts_fts(facts_fts, rank) VALUES ('integrity-check', 1)");
    } finally { m.close(); }
  }));
}

test('A-18 AC-9: of a note forgotten with its older versions nothing is left in the file once it is closed', () => onFile((file) => {
  const m = new MemoryStore(file);
  const ids = chain(m, ...Array.from({ length: 3 }, () => ({ text: 'wMARK'.repeat(80), source: readSource('https://example.com/zMARK'), quote: 'qMARK'.repeat(50) })));
  m.remember(hers('One that stays'));
  m.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const inFile = () => ['wMARK', 'zMARK', 'qMARK'].filter((w) => fs.readFileSync(file, 'latin1').includes(w));
  assert.equal(inFile().length, 3, 'they were there');
  m.forget(ids.at(-1)!, 'lysica');
  m.close();
  assert.deepEqual(inFile(), []);
}));

test('A-18 AC-9: what a forget leaves is named without its words: a version that said something else, and the same words kept as another note; each can be forgotten by its id', () => {
  const m = new MemoryStore(':memory:');
  const of = (id: number, over = {}) => ({ id, author: 'lysica', integrity: 'model', closed: 'replaced', ...over });
  const forget = (id: number) => { const { fact, also, stillKept } = m.forget(id, 'lysica'); assert.deepEqual([fact.id, fact.closed], [id, 'forgotten']); return [also, stillKept]; };
  const [eighty, under, first, last] = chain(m, 'The salary is eighty', { text: NINETY, subject: 'pay' }, NINETY, NINETY);
  assert.deepEqual(forget(last), [[first], [of(under), of(eighty)]], 'the same words about another subject said something else');
  assert.equal(m.fact(eighty)!.text, 'The salary is eighty');
  assert.deepEqual(forget(eighty), [[], [of(under)]]);
  assert.deepEqual([forget(under), left(m)], [[[], []], []]);

  const [old, stands] = chain(m, NINETY, { author: 'owner' });
  assert.deepEqual(forget(old), [[], [{ id: stands, author: 'owner', integrity: 'principal', closed: null }]], 'an old one forgotten by its id: the one that stands, here the owner\'s, is not touched, and is named');
  assert.equal(m.fact(stands)!.text, NINETY);
  m.forget(stands, 'owner');

  const [replaced] = chain(m, NINETY, 'The salary is a hundred');
  const elsewhere = m.remember(pay('the salary is NINETY', { session: { id: 's1', domain: 'bakery' } })).fact.id;
  const about = m.remember(pay(NINETY, { subject: 'pay' })).fact.id;
  const anew = m.remember(pay(NINETY)).fact.id;
  m.remember(pay('Paid on the first'));
  assert.deepEqual(forget(anew), [[], [of(about, { closed: null }), of(elsewhere, { closed: null }), of(replaced)]], 'about another subject, in another domain, and replaced by something else before the words were kept anew: notes of their own');
});

test('A-18 AC-9: a forget names also every note whose quote still holds the words forgotten or those they rested on, and no other', async () => {
  const m = new MemoryStore(':memory:');
  const said = 'My salary is ninety and I save ten a month';
  m.addEpisode(told(`${said}, since the café opened.`));
  m.addEpisode(told('Paid by the month, always', '2026-10-17T08:00:00.000Z'));
  const keep = (subject: string, text: string, quote: string, over: Partial<NewFact> = {}) => m.remember(hers(text, { subject, source: owner, quote, ...over })).fact.id;
  const forget = (id: number) => { const { also, stillKept } = m.forget(id, 'lysica'); return [also, stillKept.map((k) => [k.id, k.closed])]; };
  const salary = keep('salary', NINETY, said);
  const savings = keep('savings', 'Ten a month goes aside', `${said.toUpperCase()}, SINCE THE CAFE\u0301 OPENED.`);
  const open = keep('café', 'The café is open', 'the café opened');
  const month = keep('month', 'Counted by the month', 'ten a month');
  assert.deepEqual(forget(salary), [[], [[savings, null]]], 'its quote lies whole in another\'s, in capitals and with more around it; one that quotes only a part of it is not named');
  assert.match((await hit(m, 'aside')).lines[1], /MY SALARY IS NINETY/, 'where a search still tells it');

  const opened = keep('opening', 'The CAFÉ opened', 'since the café opened.');
  assert.deepEqual(forget(opened), [[], [[open, null], [savings, null]]], 'or its own words do');
  const later = keep('savings', 'Twelve a month goes aside', 'ten a month', { replaces: savings });
  const bare = keep('pay', 'Paid by the month', said);
  const given = keep('pay', 'Paid by the month', 'by the month, always', { replaces: bare });
  assert.deepEqual(forget(given), [[bare], [[savings, 'replaced']]], 'also one that was replaced, and for what an older version, erased with it, rested on');
  assert.deepEqual([forget(later), forget(savings)], [[[], [[month, null], [savings, 'replaced']]], [[], []]]);
});

test('A-18 AC-9: the versions of a note from before this release kept them together are found all the same', () => onFile((file) => {
  const first = new MemoryStore(file);
  const old = before(first.db);
  let one, two, three, alone: number;
  try {
    first.db.exec('DROP TRIGGER facts_forgotten; DROP TRIGGER facts_replaced; DROP INDEX facts_chain; ALTER TABLE facts DROP COLUMN chain');
    one = old.remember('salary', NINETY);
    two = old.replace(one, 'salary', 'The salary is a hundred');
    three = old.replace(two, 'salary', NINETY);
    alone = old.remember('salary', 'Paid on the first');
  } finally { first.close(); }
  const m = new MemoryStore(file);
  try {
    const four = before(m.db).replace(three, 'salary', NINETY.toUpperCase());
    const { also, stillKept } = m.forget(four, 'lysica');
    assert.deepEqual([also, stillKept.map((v) => v.id), left(m)], [[three, one], [two], [two, alone]]);
  } finally { m.close(); }
}));

test('A-18 AC-3: a hit does not say its own words twice: of a note given its source it tells what held before those words', async () => {
  const m = new MemoryStore(':memory:');
  m.addEpisode(told('My salary is ninety'));
  const keep = (text: string, at: string, over: Partial<NewFact> = {}) => m.remember(pay(text, over), `${at}T08:00:00.000Z`).fact.id;
  const bare = keep(NINETY, '2026-10-01', { taint: 'untrusted' });
  const given = keep('The salary is Ninety', '2026-10-05', { source: owner, quote: 'salary is ninety', replaces: bare });
  assert.deepEqual(await hit(m, 'salary'), { lines: ['The salary is Ninety', '(from the owner, 2026-10-16: «salary is ninety»; no domain)'], integrity: 'model' }, 'nor is it trusted less for words it does not tell');
  const next = keep('The salary is a hundred', '2026-11-01', { replaces: given });
  keep('The salary is a hundred', '2026-11-09', { source: readSource('workstream:7'), replaces: next });
  assert.equal((await hit(m, 'salary')).lines[1], '(from workstream 7, 2026-11-09; no domain) (until 2026-11-01: «The salary is Ninety»)', 'until the day the words changed');
  assert.deepEqual([m.heldBefore(next)!.id, m.heldBefore(given), m.heldBefore(bare)], [given, null, null], 'of any version, never one that came later');
  assert.deepEqual(m.forget(given, 'lysica').also, [bare], 'and the one before it, which said the same');
  assert.equal((await hit(m, 'salary')).lines[1], '(from workstream 7, 2026-11-09; no domain) (until 2026-11-01 another note held, since forgotten)');
});

test('A-18 AC-4: a note marked general stays so when it is replaced with exactly its own words and trusted no less, and brings no others; in any other way only the owner keeps the mark', async () => {
  const m = new MemoryStore(':memory:');
  m.addEpisode(told('Nobody works on Sundays'));
  m.addEpisode(answered('Nobody works on Sundays, they told me'));
  let n = 0;
  /** Whether the mark is still there after she replaces a general note; each time about a day of its own. */
  const stays = (over: Partial<NewFact>, first: Partial<NewFact> = {}) => {
    const about = { subject: `sundays ${++n}`, source: owner, quote: 'nobody works on Sundays' };
    const old = m.remember(hers('Nobody works on Sundays', { ...about, source: 'lysica', quote: null, ...first })).fact;
    m.markGeneral(old.id, true);
    return m.remember(hers('Nobody works on Sundays', { ...about, replaces: old.id, ...over })).fact.general;
  };
  assert.equal(stays({}), true, 'given its source');
  for (const source of ['task:12', 'workstream:7']) assert.equal(stays({ source: readSource(source), quote: null }), true, source);
  assert.equal(stays({ taint: 'untrusted' }, { taint: 'untrusted' }), true, 'trusted as little as the one the owner marked');
  assert.equal(stays({}, { taint: 'untrusted' }), true);
  assert.equal(stays({ source: session(), session: { id: 's1', domain: 'bakery' } }), false, 'a worker\'s words: trusted less');
  assert.equal(stays({ taint: 'untrusted' }), false, 'kept after she read outside text');
  for (const [source, quote] of [['workstream:7', 'the plan of the bakery'], ['https://example.com/plan-of-the-bakery', null]] as const) {
    assert.equal(stays({ source: readSource(source), quote }), false, `${source}: it brings a quote or an address that the owner did not mark`);
  }
  assert.equal(stays({ source: session(), session: { id: 's1', domain: 'bakery' } }, { taint: 'untrusted' }), false, 'nor a worker\'s under a note as little trusted');
  for (const text of ['Nobody works on Sundays but Ana', 'Nobody works on sundays', 'Nobody works on Mondays']) assert.equal(stays({ text }), false, text);
  assert.equal(stays({ subject: 'work' }), false, 'about something else');
  assert.equal(stays({ text: 'Nobody works on Mondays', author: 'owner', source: 'page', quote: null }), true, 'the owner\'s replacement keeps it, as before');
  assert.equal((await search(m, null, 'sundays', { domain: 'band', only: 'facts', limit: 25 })).hits.length, 6, 'and a search in another domain finds those alone');

  const marked = m.remember(hers('Closed in August', { subject: 'august' })).fact;
  m.markGeneral(marked.id, true);
  const lost = m.remember(hers('Closed in August', { subject: 'august', source: readSource('workstream:7'), taint: 'untrusted', replaces: marked.id })).fact;
  assert.equal(m.remember(hers('Closed in August', { subject: 'august', source: readSource('workstream:8'), replaces: lost.id })).fact.general, false, 'a mark that is gone does not come back by itself');
});
