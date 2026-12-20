// S-15's measurement: loads fixture.json into the real MemoryStore, runs the real search, and prints how often the
// answer comes first and in the first five, how many questions without an answer still get one, and a sweep of the
// similarity floor. It sits here because neither @fleet/memory nor @fleet/embed may hold it: both are level 1 (G-FCA),
// and this needs the two together.
//
//   node --import tsx docs/spikes/agent-memory/recall.mjs                     words only, no download
//   node --import tsx docs/spikes/agent-memory/recall.mjs --model <folder>    also by meaning (downloads ~320 MB once)
//   … --filler 2000                                                           the same among 2,000 invented episodes more
import fs from 'node:fs';
import { MemoryStore, cosine, createIndexer, rrf, search } from '@fleet/memory';
import { localEmbedder } from '@fleet/embed';

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? null : process.argv[i + 1]; };
const fx = JSON.parse(fs.readFileSync(new URL('./fixture.json', import.meta.url), 'utf8'));
const TOP = 5;

// ---- the store, filled as the hub fills it (packages/hub/src/memory/episodes.ts: who wrote a text sets its label) ----
const store = new MemoryStore(':memory:');
const recordOf = new Map(); // row key as search names it («f3», «e17») -> the fixture's record
const ids = new Map();
for (const f of fx.facts) {
  const { fact } = store.remember({ ...f, replaces: f.replaces ? ids.get(f.replaces) : null }, `${f.at}T12:00:00.000Z`);
  ids.set(f.id, fact.id);
  recordOf.set(`f${fact.id}`, f);
}
const lastEpisode = () => Number(store.db.prepare('SELECT coalesce(max(id), 0) n FROM episodes').get().n);
for (const e of fx.episodes) {
  const [title, where] = fx.sessions[e.s];
  const from = lastEpisode();
  store.addEpisode({ at: `${e.at}:00.000Z`, kind: e.k, sessionId: e.s, nodeId: 'n1', title, where, text: e.text,
    integrity: e.k === 'reply' ? 'untrusted' : e.s === 'lysica' ? 'principal' : 'model' });
  for (let id = from + 1; id <= lastEpisode(); id++) recordOf.set(`e${id}`, e);
}

/** Invented worker turns, always the same ones, so the answers sit in a store of a realistic size. */
function filler(n) {
  let seed = 7;
  const pick = (list) => { seed = (seed * 48271) % 2147483647; return list[seed % list.length]; };
  const thing = ['the importer', 'the search page', 'the export', 'the login form', 'the report builder', 'the image cache', 'the price table', 'the calendar', 'the mail queue', 'the backup job'];
  const cosa = ['el importador', 'la página de búsqueda', 'el formulario', 'el reporte', 'la tabla de precios', 'el calendario', 'la cola de correos', 'el respaldo', 'la galería de fotos', 'el carrito'];
  const en = [() => `I fixed ${pick(thing)}: it failed when the list was empty. There is a test for it and the suite passes.`,
    () => `Look at ${pick(thing)} and tell me why it takes ${pick([4, 9, 12, 30])} seconds on a slow connection.`,
    () => `${pick(thing)} now reads its settings from the environment. I left ${pick(thing)} as it was, because it belongs to another change.`,
    () => `The cost of ${pick(thing)} went from ${pick([12, 48, 95])} to ${pick([7, 31, 60])} a month after the change of ${pick(['Monday', 'Tuesday', 'Friday'])}.`];
  const es = [() => `Arreglé ${pick(cosa)}: fallaba cuando la lista venía vacía. Ya tiene su prueba y todo pasa.`,
    () => `Revisa ${pick(cosa)} y dime por qué tarda ${pick([4, 9, 12, 30])} segundos con una conexión lenta.`,
    () => `Cambié ${pick(cosa)} y dejé igual ${pick(cosa)}, porque eso va en otro cambio. Falta que lo veas en el teléfono.`,
    () => `El costo de ${pick(cosa)} bajó de ${pick([120, 480, 950])} a ${pick([70, 310, 600])} al mes desde el ${pick(['lunes', 'martes', 'viernes'])}.`];
  for (let i = 0; i < n; i++) {
    const at = new Date(Date.UTC(2026, 7, 20) + (i / n) * 120 * 86_400_000).toISOString();
    store.addEpisode({ at, kind: i % 3 ? 'reply' : 'prompt', sessionId: `x${i % 90}`, nodeId: 'n1', title: `job-${i % 90}`, where: 'laptop · /home/me/code/other', text: `${pick(i % 2 ? es : en)()} (${i})`, integrity: 'untrusted' });
  }
}
filler(Number(arg('filler') ?? 0));

// ---- the model, when asked for ----
let asked = ''; // the question as it was put: a variant may change the words looked for, never the vector
const vectors = new Map();
let embedder = null;
let local = null;
if (arg('model')) {
  local = localEmbedder({ cacheDir: arg('model'), log: (l) => console.error(l) });
  const t = Date.now();
  const indexer = createIndexer({ store, embedder: local, log: (l) => console.error(l) });
  while ((await indexer.tick()).embedded) { /* until every row has its vector */ }
  console.log(`indexed in ${Date.now() - t} ms`);
  for (const { q } of fx.questions) vectors.set(q, (await local.embed([q], 'query'))[0]);
  embedder = { model: local.model, dims: local.dims, floor: local.floor, embed: async () => [vectors.get(asked)] };
}
console.log('store', JSON.stringify(store.stats()), '\n');

// ---- scoring ----
const recordOfHit = (h) => recordOf.get(`${h.source === 'fact' ? 'f' : 'e'}${h.id}`);
const answers = (h, q) => { const r = recordOfHit(h); return Boolean(r && q.a?.[r.id] && h.text.includes(q.a[r.id])); };
/** A hit from another life: neither the question's domain nor a general one. */
const foreign = (h, q) => { const r = recordOfHit(h); return Boolean(r) && r.d !== q.d && r.d !== 'general'; };

const searched = (q, o) => search(store, o.words ? null : embedder, o.query?.(q) ?? q, { limit: 25, minSimilarity: o.floor, only: o.only });

async function run(o = {}) {
  const rows = [];
  for (const q of fx.questions) {
    asked = q.q;
    const found = o.how ? await o.how(q, o) : (await searched(q.q, o)).hits;
    const hits = found.filter((h) => o.keep?.(h, q) ?? true).slice(0, TOP);
    const at = hits.findIndex((h) => answers(h, q));
    const old = hits.findIndex((h) => q.stale?.includes(recordOfHit(h)?.id));
    rows.push({ q, hits, at, staleFirst: old >= 0 && (at < 0 || old < at), foreign: hits.some((h) => foreign(h, q)) });
  }
  return rows;
}
const count = (rows, f) => rows.filter(f).length;
function line(name, rows) {
  const a = rows.filter((r) => r.q.t !== 'none');
  const none = rows.filter((r) => r.q.t === 'none');
  const hits = none.reduce((n, r) => n + r.hits.length, 0);
  console.log(`${name.padEnd(38)} ${String(count(a, (r) => r.at === 0)).padStart(2)}/${a.length}  ${String(count(a, (r) => r.at >= 0)).padStart(2)}/${a.length}`
    + `   ${String(count(none, (r) => r.hits.length)).padStart(2)}/${none.length} (${hits} hits)`.padEnd(20)
    + `  ${count(rows, (r) => r.staleFirst)}/${count(rows, (r) => r.q.stale)}`.padEnd(8) + `  ${count(rows, (r) => r.foreign)}/${rows.length}`);
}
const head = () => console.log(`${''.padEnd(38)} first  in 5   answered with none  old 1st  other domain`);
function byType(name, rows) {
  const cell = (t) => { const a = rows.filter((r) => r.q.t === t); return `${t} ${count(a, (r) => r.at === 0)} and ${count(a, (r) => r.at >= 0)} of ${a.length}`; };
  console.log(`  ${name}: ${['same', 'crossed', 'changed', 'recent'].map(cell).join('; ')}`);
}

// ---- variants: what a change to the search or the store would give ----
// Words that only build a sentence (question words, articles, pronouns, prepositions, auxiliaries), from grammar, not
// from the questions: memory's own list holds about half of them.
const GRAMMAR = new Set(`am is are was were be been being have has had having do does did doing can could will would shall should may might must
 i you he she it we they me him her us them my your his its our their this that these those who whom whose which what when where why how many much
 any some no not so if then than there here of in on at by for with about against between into through during before after above below to from up
 down out off over under again once all both each few more most other only own same too very just now and or but the a an s t
 que cual cuales quien quienes cuando cuanto cuanta cuantos cuantas donde como por para con sin sobre entre hasta desde hacia segun durante ante tras
 yo tu el ella nosotros ustedes ellos ellas me te se nos les le la las lo los mi mis tus su sus nuestro nuestra un una unos unas este esta esto estos
 estas ese esa eso esos esas aquel aquella ser es son soy somos fue fueron era eran sido estar estan estaba estamos haber ha han hay habia he hemos
 tener tiene tienen tenemos tenia ir va van vamos voy poder puede pueden puedo deber debe y o u ni pero si no ya mas muy tan tambien al del a de en`.split(/\s+/));
const bare = (q) => q.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().match(/[\p{L}\p{N}_-]+/gu).filter((w) => !GRAMMAR.has(w)).join(' ') || q;
const wall = (h, q) => !foreign(h, q);
/** The wall as the hub could draw it today: Lysica runs above every domain's folder, so what is said to her has none. */
const wallByFolder = (h, q) => wall(h, q) && (recordOfHit(h)?.s !== 'lysica' || recordOfHit(h).d === 'general');

/** Every standing row with its vector and the question's cosine to it, nearest first: facts and episodes in one list. */
let stored = [];
const nearest = (q) => stored.map((r) => ({ ...r, cos: cosine(vectors.get(q.q), r.v) })).sort((a, b) => b.cos - a.cos);
/** Today's fusion with one change: the meaning side is one list, not one for facts and one for episodes. */
async function oneMeaningList(q, o) {
  const said = [(await searched(q.q, { words: true, only: 'facts' })).hits, (await searched(q.q, { words: true, only: 'episodes' })).hits];
  const meant = nearest(q).filter((r) => r.cos >= (o.floor ?? embedder.floor)).slice(0, 40);
  const key = (h) => `${h.source === 'fact' ? 'f' : 'e'}${h.id}`;
  const byKey = new Map([...meant, ...said.flat()].map((h) => [key(h), h]));
  const scores = rrf([...said, meant].map((l) => l.map(key)));
  return [...scores].sort((a, b) => b[1] - a[1]).map(([k]) => byKey.get(k));
}

head();
const words = await run({ words: true });
line('words only (today)', words);
line('words only, grammar words dropped', await run({ words: true, query: bare }));
line('words only, inside the domain', await run({ words: true, keep: wall }));
byType('words only, first and in 5', words);

if (embedder) {
  stored = ['facts', 'episodes'].flatMap((t) => store.db.prepare(`SELECT id, text, embedding FROM ${t} WHERE embedding IS NOT NULL ${t === 'facts' ? 'AND valid_to IS NULL' : ''}`).all()
    .map((r) => ({ source: t.slice(0, -1), id: Number(r.id), text: String(r.text).slice(0, 700), v: new Float32Array(new Uint8Array(r.embedding).buffer) })));
  console.log();
  head();
  const today = await run();
  line(`words and meaning (today, ${embedder.floor})`, today);
  line('  grammar words dropped', await run({ query: bare }));
  line('  only what meaning also found', await run({ keep: (h) => h.by.includes('meaning') }));
  line('  inside the domain', await run({ keep: wall }));
  line('  the same, her session unlabelled', await run({ keep: wallByFolder }));
  line('  one meaning list', await run({ how: oneMeaningList }));
  line('floor 0.40, inside the domain', await run({ floor: 0.4, keep: wall }));
  line('  the same, her session unlabelled', await run({ floor: 0.4, keep: wallByFolder }));
  line('floor 0.35', await run({ floor: 0.35 }));
  line('  inside the domain', await run({ floor: 0.35, keep: wall }));
  line('  one meaning list', await run({ floor: 0.35, how: oneMeaningList }));
  line('  one meaning list, inside the domain', await run({ floor: 0.35, how: oneMeaningList, keep: wall }));
  line('no floor, no words, nearest first', await run({ how: nearest }));
  byType('words and meaning, first and in 5', today);
  console.log('  not in the first five:', today.filter((r) => r.q.t !== 'none' && r.at < 0).map((r) => `«${r.q.q}»`).join(' ') || 'none');
  console.log('\nthe floor');
  head();
  for (let f = 0.3; f < 0.76; f += 0.05) line(`floor ${f.toFixed(2)}`, await run({ floor: f }));
  console.log('\nthe floor, one meaning list, inside the domain');
  head();
  for (let f = 0.3; f < 0.76; f += 0.05) line(`floor ${f.toFixed(2)}`, await run({ floor: f, how: oneMeaningList, keep: wall }));

  // How far apart the model puts a right answer and the best of what is there when there is no answer.
  const right = (q) => nearest(q).find((r) => q.a[recordOfHit(r)?.id]).cos;
  const spread = (name, list) => { const s = [...list].sort((a, b) => a - b); console.log(`${name.padEnd(46)} lowest ${s[0].toFixed(2)}  middle ${s[s.length >> 1].toFixed(2)}  highest ${s.at(-1).toFixed(2)}`); };
  console.log('\ncosine');
  const of = (...t) => fx.questions.filter((q) => t.includes(q.t));
  spread('the right record, same language', of('same').map(right));
  spread('the right record, other language', of('crossed').map(right));
  spread('the right record, «the last thing I said»', of('recent').map(right));
  spread('the best record when there is no answer', of('none').map((q) => nearest(q)[0].cos));
  const t = performance.now();
  for (const q of fx.questions) { asked = q.q; await search(store, embedder, q.q); }
  console.log(`\none search, its vector ready: ${((performance.now() - t) / fx.questions.length).toFixed(1)} ms`);
  local.close();
}
store.close();
