// Run as a process of its own by stray.test.ts: a hub with the handlers of main.ts, one good connection, and plugins that
// throw where nobody waits. Prints what came of each as JSON; a hub that fell prints nothing.
import { thing, host, form, until, sleep, Data } from './host.testkit.ts';
import { strayed } from './index.ts';

const WORDS = 'sekrit-words-of-a-stranger';
const fatal: string[] = [];
// host.testkit.ts brings the test runner, which takes every such error for its own.
for (const of of ['uncaughtException', 'unhandledRejection']) process.removeAllListeners(of);
process.on('uncaughtException', (e) => { if (!strayed(e, true)) fatal.push(String(e)); });
process.on('unhandledRejection', (e) => { if (!strayed(e, false)) fatal.push(String(e)); });

const named = (id: string, over: Parameters<typeof thing>[0]) => { const p = thing(over); return { ...p, manifest: { ...p.manifest, id } }; };
const later = () => new Promise((r) => setImmediate(r));
const reads = { good: 0, hangs: 0 };
const { h, inst, logs, health } = host([
  named('good', { refresh: async (c) => { reads.good++; c.save({ n: reads.good, by: '' }); } }),
  // What it waits for never comes, since what would have answered threw.
  named('hangs', { refresh: () => new Promise<void>(() => { reads.hangs++; queueMicrotask(() => { throw new TypeError(WORDS); }); }) }),
  named('forgets', { refresh: async (c) => { void later().then(() => { throw new Error(WORDS); }); c.save({ n: 1, by: '' }); } }),
  named('listener', { refresh: async (c) => { c.signal.addEventListener('abort', () => { throw new Error(WORDS); }); c.save({ n: 1, by: '' }); } }),
  named('listens', { refresh: undefined, listen: async (c, l) => { c.save({ n: 1, by: '' }); l.ok(); void later().then(() => queueMicrotask(() => { throw new RangeError(WORDS); })); return () => {}; } }),
  named('draws', { cards: (all) => { if (all.some((c) => Data.safeParse(c.data).success)) queueMicrotask(() => { throw new Error(WORDS); }); return []; } }),
  named('presses', { cards: (all) => all.map((c) => ({ id: 'sum', instance: c.instance, title: 'All', tone: 'quiet', blocks: [], actions: [{ id: 'press', label: 'Press' }] })), actions: { press: { run: () => new Promise<void>(() => { queueMicrotask(() => { throw new Error(WORDS); }); }) } } }),
]);
h.serve();
await sleep(1);
const ids: Record<string, string> = {};
for (const p of ['good', 'hangs', 'forgets', 'listener', 'listens', 'draws', 'presses']) ids[p] = await h.create(p, form());
await until('all read', () => ['good', 'forgets', 'listener', 'draws', 'presses'].every((p) => inst(ids[p]).health === 'ok') && ['hangs', 'listens'].every((p) => ['stale', 'error'].includes(inst(ids[p]).health)));
await sleep(50);
const pressed = await h.act('presses', { instance: ids.presses, card: 'sum', item: null, action: 'press', at: null }).then(() => 'done', (e: Error) => e.message);
const before = reads.good;
await h.again(ids.good);
await until('the good one goes on', () => reads.good > before);
const says = Object.fromEntries(Object.entries(ids).map(([p, id]) => [p, inst(id).health]));
await h.standby();
console.log(JSON.stringify({ fatal, says, pressed, health, logs, leaks: [...logs, pressed].some((l) => l.includes(WORDS)), hangs: reads.hangs }));
process.exit(0);
