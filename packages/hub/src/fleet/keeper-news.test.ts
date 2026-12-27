// Lysica hears what became of Fleet's releases (ADR-006) once, as a prompt of Fleet's own, when nothing is in its way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTE_FROM_FLEET } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { exitedLysica, launchedNow, stub } from './keeper.testkit.ts';
import { OLDER_NODE } from './note.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const CHANGES = { subjects: ['First change', 'Second change'], total: 2, dropped: 0 };

/** Lysica idle with her current launch, and a release of two commits just live. */
function live(opts: Parameters<typeof stub>[0] = {}) {
  const t = stub(opts);
  t.hub.sessions.set('her', { ...exitedLysica(), id: 'her', state: 'idle' });
  launchedNow(t, 'her');
  t.hub.news.live(B, A, CHANGES);
  const told = () => t.calls.filter((c) => c.method === 'session.note').map((c) => String(c.params.text));
  return { ...t, told };
}

test('O-10 AC-2, AC-3: a release that goes live is told to her once, with both subjects, sent and audited as the system', async () => {
  const t = live();
  await t.keeper.settle();
  await t.keeper.settle();
  assert.equal(t.told().length, 1);
  assert.ok(t.told()[0].startsWith(NOTE_FROM_FLEET));
  assert.match(t.told()[0], /bbbbbbbbbbbb[\s\S]*- First change\n- Second change/);
  assert.deepEqual(t.audits, ['prompt']);
  assert.deepEqual(t.senders, ['system'], 'the hub\'s record of who sent what has it as the hub\'s own (A-17)');
  // Then it is taken back: one more.
  t.hub.news.back(B, A, 'the new hub exited (exit code 3)');
  await t.keeper.settle();
  await t.keeper.settle();
  assert.equal(t.told().length, 2);
  assert.match(t.told()[1], /taken back[\s\S]*exit code 3/);
});

test('it waits for her: mid-turn, the owner typing, a resume prompt pending, her computer updating, this hub replaced', async () => {
  const t = live();
  const her = t.hub.sessions.get('her')!;
  const waits = async (what: string, set: () => void, undo: () => void) => {
    set();
    await t.keeper.settle();
    assert.equal(t.told().length, 0, what);
    undo();
  };
  await waits('mid-turn', () => t.hub.sessions.set('her', { ...her, state: 'busy' }), () => t.hub.sessions.set('her', her));
  await waits('the owner is typing into her', () => { t.hub.humanIsActive = () => true; }, () => { t.hub.humanIsActive = () => false; });
  await waits('a rotation\'s resume prompt goes first', () => t.hub.pendingResume.add('her'), () => t.hub.pendingResume.clear());
  await waits('her computer has the release still to take', () => { t.hub.releases.awaitsUpdate = () => true; }, () => { t.hub.releases.awaitsUpdate = () => false; });
  await waits('a release is in its canary: what is live may be gone in a moment', () => { t.hub.release.releasing = true; }, () => { t.hub.release.releasing = false; });
  await waits('a note of Fleet\'s is on its way into her', () => t.hub.telling.set('her', Promise.resolve()), () => t.hub.telling.clear());
  await waits('her computer is restarting', () => { t.hub.releases.restarting = () => ['n1']; }, () => { t.hub.releases.restarting = () => []; });
  const hub = t.hub as unknown as { handingOver: boolean };
  await waits('another hub has the port', () => { hub.handingOver = true; }, () => { hub.handingOver = false; });
  await t.keeper.settle();
  assert.equal(t.told().length, 1, 'nothing in the way: told');
});

test('a release that runs without a canary of its own (fleet-keeper starts it again after it could not) is told too, with what it changed', async () => {
  const t = live();
  await t.keeper.settle();
  t.hub.news.back(B, A, 'could not start it this time');
  t.hub.release.release = A;
  await t.keeper.settle();
  await t.keeper.settle();
  assert.equal(t.told().length, 2);
  t.hub.release.release = B; // the next start of fleet-keeper
  await t.keeper.settle();
  await t.keeper.settle();
  assert.equal(t.told().length, 3);
  assert.match(t.told()[2], /Release bbbbbbbbbbbb of Fleet is live; before it ran aaaaaaaaaaaa[^]*- First change/);
  assert.deepEqual(t.hub.news.changesOf(B), CHANGES);
});

test('a new charter comes first: she is restarted with it, and then told', async () => {
  const t = live();
  t.settings.clear(); // launched with something this hub does not know
  await t.keeper.settle();
  assert.deepEqual(t.calls.map((c) => c.method), ['session.kill'], 'not told a moment before she restarts');
  await t.keeper.settle(); // revived, idle
  await t.keeper.settle();
  assert.deepEqual(t.calls.map((c) => c.method), ['session.kill', 'session.revive', 'session.note']);
});

test('while her note is being typed, the hub says so: a prompt of the owner\'s waits for it', async () => {
  const t = live();
  const during: boolean[] = [];
  const rpc = t.hub.rpc;
  t.hub.rpc = (...a: Parameters<typeof rpc>) => { const r = rpc(...a); queueMicrotask(() => during.push(t.hub.telling.has('her'))); return r; };
  await t.keeper.settle();
  assert.deepEqual([during, t.told().length, t.hub.telling.size], [[true], 1, 0]);
});

test('a note that was never typed is kept for later; one that may have been is not told twice', async (c) => {
  const unsent = live({ failSubmit: new HttpError(503, 'node offline', true) });
  await unsent.keeper.settle();
  assert.equal(unsent.hub.news.untold().length, 1);
  assert.deepEqual(unsent.events, ['lysica.news.failed']);
  await unsent.keeper.settle();
  assert.equal(unsent.told().length, 1, 'not tried again at every step');
  c.mock.timers.enable({ apis: ['Date'], now: Date.now() + 61_000 });
  await unsent.keeper.settle();
  assert.deepEqual([unsent.told().length, unsent.events], [2, ['lysica.news.failed']], 'tried again after a minute, and the same is not said again');
  c.mock.timers.reset();
  const unknown = live({ failSubmit: new HttpError(504, 'node rpc session.submit timed out') });
  await unknown.keeper.settle();
  assert.deepEqual(unknown.hub.news.untold(), []);
  const waits = live({ submitted: false, queued: true });
  await waits.keeper.settle();
  assert.deepEqual([waits.events, waits.hub.news.untold()], [[], []], 'typed, and waits for its Enter or her turn');
  const reason = 'It began to ask something as this was typed', took = live({ submitted: false, reason });
  const said: unknown[] = [], { event } = took.hub;
  took.hub.event = (e) => { said.push((e as { data?: unknown }).data); return event.call(took.hub, e); };
  await took.keeper.settle();
  assert.deepEqual([said, took.hub.news.untold()], [[{ error: reason, again: false }], []], 'a question took it: said as its computer says it, not that it waits there');
  const ignored = live({ submitted: false });
  await ignored.keeper.settle();
  assert.deepEqual([ignored.events, ignored.hub.news.untold()], [['lysica.news.failed'], []], 'typed but not taken: said, not typed again');
});

test('words in her prompt box hold the note back, which her node says as it types nothing: said once, kept, and told once the box is empty', async (c) => {
  const box: { failSubmit?: Error } = { failSubmit: new HttpError(400, 'words stand in its prompt box', true) };
  const t = live(box);
  await t.keeper.settle();
  assert.deepEqual([t.told().length, t.hub.news.untold().length, t.events], [1, 1, ['lysica.news.failed']]);
  c.mock.timers.enable({ apis: ['Date'], now: Date.now() + 61_000 });
  await t.keeper.settle();
  assert.deepEqual([t.told().length, t.events], [2, ['lysica.news.failed']], 'tried again after a minute, not said again');
  c.mock.timers.setTime(Date.now() + 61_000);
  delete box.failSubmit; // sent or cleared
  await t.keeper.settle();
  assert.deepEqual([t.told().length, t.hub.news.untold(), t.audits], [3, [], ['prompt']], 'the box empty: told, and audited once');
  c.mock.timers.reset();
});

test('a node of a release before session.note types nothing: the note waits for its update, and the owner reads why', async () => {
  const t = live({ failSubmit: new HttpError(400, 'unknown method session.note', true) });
  const said: unknown[] = [];
  t.hub.event = (e: { kind: string; data?: unknown }) => { t.events.push(e.kind); said.push((e as { data?: unknown }).data); };
  await t.keeper.settle();
  assert.equal(t.hub.news.untold().length, 1, 'kept');
  assert.deepEqual(said, [{ error: OLDER_NODE, again: true }]);
  assert.equal(t.calls.some((c) => c.method === 'session.submit'), false, 'never sent where nothing would look at the box');
});
