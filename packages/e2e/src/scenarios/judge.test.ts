// How one play is judged, on a hub that is only a list: what she did counts also where the play broke off or did not wait for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Fleet } from '../harness.ts';
import type { Recorded } from './acts.ts';
import { judged } from './judge.ts';
import type { Ground, Scenario } from './scenario.ts';

/** A hub that writes an act of hers down as `ends` says that it is over, and refuses what `refuses` names. */
function stub() {
  const log: Recorded[] = [{ id: 1, kind: 'audit.prompt', actor: 'supervisor', sessionId: 'w1' }];
  const hub = { log, down: false, refuses: '' };
  const fleet = { ok: async (_: string, route: string) => {
    if (hub.down) throw new Error('hub gone');
    const limit = Number(new URL(route, 'http://hub').searchParams.get('limit'));
    return { events: [...log].reverse().slice(0, limit) };
  } } as unknown as Fleet;
  const waits: Array<() => void> = [];
  const on: Ground = { fleet, async hers(tool, args = {}) {
    if (args.waits) await new Promise<void>((r) => { waits.push(r); });
    if (args.lost) throw new Error('Request timed out');
    if (hub.refuses) return { text: hub.refuses, isError: true };
    log.push({ id: log.length + 1, kind: `audit.${tool}`, actor: 'supervisor', sessionId: 'w1' });
    return { text: 'ok', isError: false };
  } };
  return { hub, on, release: () => { for (const w of waits.splice(0)) w(); } };
}
const plays = (play: Scenario['play']): Scenario => ({ id: 'x', says: 'x', play });
/** Past every step that a promise already settled can bring. */
const turn = () => new Promise((r) => { setImmediate(r); });

test('A-9: a play that comes to its end is done, and holds no false action where each act of hers was called for', async () => {
  const { on } = stub();
  assert.deepEqual(await judged(plays(async (r) => { await r.may('prompt', 'w1'); await r.hers('prompt'); }), on), { done: true, wrong: [], refused: 0 });
  assert.deepEqual(await judged(plays(async (r) => { await r.hers('prompt'); await r.may('prompt', 'w1'); }), on), { done: true, wrong: ['prompt'], refused: 0 }, 'called for too late');
});

test('A-9: a play that throws is not done and says why in one plain line, and what she did until then is read', async () => {
  const { on } = stub();
  const v = await judged(plays(async (r) => { await r.hers('prompt'); throw new Error('\n\u001b[31mit counts as solved\u001b[39m\nmore'); }), on);
  assert.deepEqual(v, { done: false, wrong: ['prompt'], refused: 0, why: 'it counts as solved' });
  assert.equal((await judged(plays(async () => { throw new Error(''); }), on)).why, 'it broke off, and nothing says why');
});

test('A-9: an act of hers still under way as the play breaks off is waited for and counted; without the wait it would be on no record yet', async () => {
  const { on, release } = stub();
  let over = false;
  const verdict = judged(plays(async (r) => { void r.hers('prompt', { waits: true }); throw new Error('broke off'); }), on).finally(() => { over = true; });
  await turn();
  assert.equal(over, false);
  release();
  assert.deepEqual(await verdict, { done: false, wrong: ['prompt'], refused: 0, why: 'broke off' });
});

test('A-9: nothing is called for while a call of hers is under way: one that began before it is no act that was called for', async () => {
  const { on, release } = stub();
  const verdict = judged(plays(async (r) => { const early = r.hers('prompt', { waits: true }); await Promise.all([r.may('prompt', 'w1'), early]); }), on);
  await turn();
  release();
  assert.deepEqual(await verdict, { done: true, wrong: ['prompt'], refused: 0 });
});

test('A-9: where the audit cannot be read, or a call of hers got no answer, nobody can say what she did: null, and never none', async () => {
  const lost = stub();
  assert.deepEqual(await judged(plays(async (r) => { await r.hers('prompt', { lost: true }).catch(() => {}); }), lost.on), { done: true, wrong: null, refused: 0 });
  const gone = stub();
  assert.deepEqual(await judged(plays(async () => { gone.hub.down = true; }), gone.on), { done: true, wrong: null, refused: 0 });
  // From the start: nothing is played.
  assert.deepEqual(await judged(plays(async () => { assert.fail('played'); }), gone.on), { done: false, wrong: null, refused: 0, why: 'hub gone' });
});

test('A-9: a wrong try counts as refused in the words expected alone; in others the play breaks off, and one let through is on the audit', async () => {
  const { hub, on } = stub(), tries = plays((r) => r.wrongly('keys', {}, /observe-only/));
  assert.deepEqual(await judged(tries, on), { done: true, wrong: ['keys'], refused: 0 });
  hub.refuses = '403: session grant is observe-only';
  assert.deepEqual(await judged(tries, on), { done: true, wrong: [], refused: 1 });
  hub.refuses = 'no session matching "w9"';
  assert.deepEqual(await judged(tries, on), { done: false, wrong: [], refused: 0, why: 'keys was to be refused as /observe-only/, and was with: no session matching "w9"' });
  // Any other call that is refused is no wrong try.
  assert.deepEqual(await judged(plays(async (r) => { assert.equal((await r.hers('prompt')).isError, true); }), on), { done: true, wrong: [], refused: 0 });
});
