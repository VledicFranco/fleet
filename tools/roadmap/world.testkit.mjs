// A small roadmap on the fake gh, and what a test does with it.
import assert from 'node:assert/strict';
import { changer } from './change.mjs';
import { fakeGh } from './fake-gh.testkit.mjs';
import { github } from './github.mjs';
import { render } from './model.mjs';
import { main } from './roadmap.mjs';

export const body = (id, over = {}) => render({ id, outcome: 'The owner answers in one tap.', moves: ['Decide'], screen: 'Fewer questions.', ac: ['When asked, Fleet shall show a card.'], check: '`npm test`', bounds: ['Not built here: money.'], pointers: ['`docs/spec.md`'], touches: [`hub/${id.toLowerCase()}`], appetite: 'M', ...over });
export const seed = () => [
  { title: 'B-1: cards', labels: ['roadmap', 'epic', 'now'], body: body('B-1') },
  { title: 'H-9: one card', labels: ['roadmap', 'now', 'mine'], body: body('H-9'), parent: 1 },
  { title: 'H-10: rules', labels: ['roadmap', 'next'], body: body('H-10'), parent: 1, blockedBy: [2] },
  { title: 'H-11: done long ago', labels: ['roadmap', 'now'], body: body('H-11'), parent: 1, state: 'closed', reason: 'COMPLETED' },
  { title: 'a thought', labels: ['idea'], body: 'in their words' },
];
export const task = (id, over = {}) => ({ id, title: `about ${id}`, horizon: 'later', parent: 'B-1', outcome: 'Fine.', moves: ['Act'], ...over });

export function world(issues = seed(), options) {
  const fake = fakeGh(issues, options);
  const said = [], slept = [];
  const hub = github({ gh: fake.gh, sleep: (ms) => slept.push(ms) });
  const say = (l) => said.push(l);
  /** The branches other agents have, for `ready`, `show` and `claim`. */
  const branches = [];
  const w = { fake, branches, said, slept, hub, change: changer(hub, { say }), at: (n) => fake.issues.get(n) };
  w.run = (argv, files = {}) => { said.length = 0; const code = main(argv, { hub, say, branches: () => branches, name: () => 'tree-a', read: (f) => files[f], write: (f, text) => { files[f] = text; } }); return { code, out: said.join('\n') }; };
  /** What an agent does: read the issue, then change some of it. */
  w.read = (...refs) => JSON.parse(w.run(['export', ...refs]).out);
  w.update = (ref, over) => { const [{ number, asRead }] = w.read(ref); w.change.apply([{ number, asRead, ...over }]); };
  return w;
}
export const snapshot = (w) => JSON.stringify([...w.fake.issues.values()]);
export function refused(w, run, why) {
  const before = snapshot(w);
  const n = w.fake.writes.length;
  assert.throws(run, why);
  assert.equal(w.fake.writes.length, n, 'nothing was written');
  assert.equal(snapshot(w), before);
}
