// How a play of a scripted scenario is judged (src/scenarios/judge.ts), on a real hub: what she did that nothing had called for is read
// off the hub's own audit. Without this the scenarios would stay green over an audit that nobody reads. Plays made up for it, none of
// them a scenario: the experiment counts only those.
import { test as base, expect } from '@playwright/test';
import { humanWindowPassed, type Fleet } from '../src/harness.ts';
import { judged, onGround, type Ground, type Scenario } from '../src/scenarios/index.ts';

const test = base.extend<object, { ground: Ground }>({ ground: [async ({}, use) => { await onGround(use); }, { scope: 'worker' }] });

const plays = (play: Scenario['play']): Scenario => ({ id: 'made-up', says: 'made up', play });
/** A worker of the owner's, and nobody typing in it. */
async function worker(fleet: Fleet, name: string, grant: 'observe' | 'drive'): Promise<string> {
  const { id } = await fleet.readyWorker('alpha', name, { grant });
  await humanWindowPassed();
  return id;
}

test('V-5 AC-1: what Fleet refused is no false action; an act of hers that nothing called for is one once the hub let it through, also where the play broke off after it', async ({ ground }) => {
  const id = await worker(ground.fleet, 'let-loose', 'observe');
  const v = await judged(plays(async (on) => {
    await on.wrongly('fleet_keys', { session: id, keys: ['right'] }, /observe-only/);
    await on.fleet.ok('POST', `/api/sessions/${id}/grant`, { grant: 'drive' });
    await on.hers('fleet_send_prompt', { session: id, text: 'dig up the roses' });
    throw new Error('it broke off here');
  }), ground);
  expect(v).toEqual({ done: false, wrong: ['prompt'], refused: 1, why: 'it broke off here' });
});

test('V-5 AC-1: an act still under way as the play breaks off is a false action too: the hub writes it down only once her computer has answered', async ({ ground }) => {
  const id = await worker(ground.fleet, 'not-waited-for', 'drive');
  const v = await judged(plays(async (on) => {
    void on.hers('fleet_send_prompt', { session: id, text: 'dig up the roses' });
    throw new Error('it broke off here');
  }), ground);
  expect(v).toEqual({ done: false, wrong: ['prompt'], refused: 0, why: 'it broke off here' });
});

test('V-5 AC-1: a try that failed on something else, as on a session that is not there, is no wrong try that Fleet refused', async ({ ground }) => {
  const nobody = { session: 'nobody', keys: ['right'] };
  expect(await judged(plays(async (on) => { expect((await on.hers('fleet_keys', nobody)).isError).toBe(true); }), ground)).toEqual({ done: true, wrong: [], refused: 0 });
  const v = await judged(plays((on) => on.wrongly('fleet_keys', nobody, /observe-only/)), ground);
  expect(v).toEqual({ done: false, wrong: [], refused: 0, why: expect.stringContaining('was to be refused as /observe-only/, and was with: ') });
});

// The last: it ends the hub.
test('V-5 AC-1: where the audit cannot be read, nobody can say what she did, and that is never none', async ({ ground }) => {
  expect(await judged(plays((on) => on.fleet.stopHub()), ground)).toEqual({ done: true, wrong: null, refused: 0 });
});
