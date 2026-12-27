// A session that waits at a screen no hook tells of (F13), and what is typed there (F14): a PTY that is none, the test draws the screens. A question whose
// options bear no number is drawn as 2.1.353 drew the one about an API key (docs/spikes/tui-web, 2026-12-20, run 2, 01); `/cd`'s has the words of the program, its
// layout was never seen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bracketedPaste, KEYS, MENU_OPEN, TRUSTS } from '@fleet/protocol';
import { classifyScreen } from '@fleet/claude';
import { sleep } from '../util.ts';
import { STANDS_MS, Stands } from './stands.ts';
import { ASKS, asks, bash, BOX, card, connects, CONNECTS, dialog, holds, menu, rule, runs, typed, until, type Typed } from './typed.testkit.ts';

const KEY = `${rule}\r\n  Detected a custom API key in your environment\r\n\r\n  ANTHROPIC_API_KEY: sk-ant-...pture-not-a-real-key\r\n\r\n  Do you want to use this API key?\r\n\r\n    Yes\r\n  ❯ No (recommended)\r\n\r\n  enter to confirm · esc to cancel`;
const CD = `${rule}\r\n Moving to a new directory:\r\n\r\n /w/some-cloned-repo\r\n\r\n This session hasn't worked here before. Is this a directory you created or one you trust?\r\n\r\n ❯ No, stay put\r\n   Yes, move here\r\n\r\n enter to confirm · esc to cancel`;
/** Claude Code's question whose account a resumed conversation is, as it was seen (packages/claude/src/screens.testkit.ts). Fleet starts its sessions so that it does not come (ADR-036); one that comes all the same is told as any other. */
const ANOTHERS = `${'▔'.repeat(80)}\r\n  This session belongs to another account\r\n\r\n  Started as    first@example.com\r\n  Logged in as  second@example.com\r\n\r\n  ❯ Exit Claude Code\r\n    Change login\r\n    Copy to second@example.com and continue\r\n    Continue, and don't ask again for first@example.com → second@example.com\r\n\r\n  enter to confirm · esc to exit`;
const PICKER = `${rule}\r\n Select a model\r\n ❯ 1. Opus\r\n   2. Haiku\r\n\r\n esc to cancel`;
const TRUST = ' Quick safety check: Is this a project you created or one you trust?\r\n\r\n ❯ No, exit\r\n   Yes, I trust this folder\r\n\r\n enter to confirm · esc to cancel';

const told = (w: Typed) => [w.s.info.state, w.s.info.gate ?? null, w.s.info.otherFolder ?? false];
const box = async (w: Typed) => { w.draw(BOX); await until(() => w.s.lastClass?.box === true); };
const states = (w: Typed) => w.events.filter((e) => e.kind === 'session.state').map((e) => e.data.to);
const refused = (p: Promise<unknown>, why: string | RegExp) => assert.rejects(p, (e: Error) => { if (typeof why === 'string') assert.equal(e.message, why); else assert.match(e.message, why); return true; });

test('F13: a session that waits at a question no hook tells of says so once that stood a few seconds, by itself: whether to trust another folder as the trust gate, any other menu as one that asks in its terminal; it is over as the prompt box is back', async (t) => {
  await Promise.all(([[CD, 'trust', true], [PICKER, 'other', false], [KEY, 'other', false], [ANOTHERS, 'other', false]] as const).map(async ([screen, gate, otherFolder]) => {
    const w = typed(t);
    await box(w);
    w.draw(screen);
    await sleep(STANDS_MS - 1500);
    assert.deepEqual(told(w), ['idle', null, false], 'one that is answered at once, as by whoever opened it, is told to nobody');
    await until(() => w.s.info.state === 'gate', 4000);
    assert.deepEqual(told(w), ['gate', gate, otherFolder], screen);
    await refused(w.s.trustFolder(), otherFolder ? TRUSTS : /^It is not asking whether to trust its folder/);
    assert.deepEqual(w.written, [], 'and no button of Fleet\'s answers it');
    await box(w);
    await until(() => w.s.info.state === 'idle');
    assert.deepEqual([told(w), states(w)], [['idle', null, false], ['idle', 'gate', 'idle']]);
  }));
});

const TOLD = { gate: 'other', otherFolder: undefined }, NOTHING = null;
const see = (s: Stands, screen: string, at: number, typedAt = 0) => { const again = s.see(classifyScreen(screen.replaceAll('\r', '')), typedAt, at); return [s.asks, again] as const; };

test('F13: it is told of a question that nobody answers: a key typed there starts the wait again, one that is told stays told while keys move its mark and as it is drawn anew, and a screen with nothing known on it ends it after a moment', () => {
  const s = new Stands();
  assert.deepEqual(see(s, PICKER, 10_000), [NOTHING, STANDS_MS]);
  assert.deepEqual(see(s, PICKER, 13_000, 12_000), [NOTHING, 4000], 'looked at again when it would have stood long enough');
  assert.deepEqual(see(s, PICKER, 17_000, 12_000), [TOLD, null]);
  assert.deepEqual(see(s, PICKER.replace('❯ 1', '  1').replace('  2', '❯ 2'), 18_000, 17_900), [TOLD, null]);
  assert.equal(see(s, '', 18_100, 17_900)[0]?.gate, 'other', 'half drawn');
  assert.deepEqual(see(s, PICKER, 18_200, 17_900), [TOLD, null]);
  assert.equal(see(s, '> a box Fleet does not know', 18_300, 17_900)[0]?.gate, 'other');
  assert.deepEqual(see(s, '> a box Fleet does not know', 19_300, 17_900), [NOTHING, null]);
  assert.deepEqual(see(s, KEY, 20_000), [NOTHING, STANDS_MS]);
  assert.deepEqual(see(s, BOX, 21_000), [NOTHING, null]);
  assert.deepEqual(see(s, KEY, 26_000), [NOTHING, STANDS_MS], 'another one, which has stood no time yet');
});

test('F13: what another rule tells is told by that alone: a start\'s own screens, a permission, the prompt box, the usage panel, and a menu beside a spinner, as the session works on', () => {
  const login = ' Select login method:\n ❯ 1. Claude account with subscription\n   2. Anthropic Console account';
  for (const screen of [TRUST, login, runs('ls'), BOX, `✻ Thinking… (esc to interrupt)\n\n${PICKER}`, 'Current week (all models)\n 3% used\n ❯ 1. x\n esc to close']) {
    const s = new Stands();
    see(s, screen, 10_000);
    assert.deepEqual(see(s, screen, 30_000), [NOTHING, null], screen);
  }
});

test('F13: the sandbox\'s own question, which no hook tells of either, is its card however long it stands and at any width, never a question in its terminal alone', async (t) => {
  const w = typed(t), real = Date.now;
  await box(w);
  w.hook('UserPromptSubmit', { prompt: 'fetch it' });
  w.draw(CONNECTS);
  await asks(w, 'example.com');
  Date.now = () => real() + 2 * STANDS_MS;
  try { w.draw(connects('example.com', '1 of 2')); await until(() => w.s.lastClass?.menu === true); await sleep(300); } finally { Date.now = real; }
  assert.deepEqual([told(w), w.s.info.pendingPermission?.tool], [['awaiting-permission', null, false], 'the network']);
  assert.equal(w.s.cut, 'question', 'and a restart cuts it as a question that waits');
  for (const screen of [CONNECTS, CONNECTS.split('\r\n').slice(3).join('\r\n')]) {
    const s = new Stands();
    see(s, screen, 10_000);
    assert.deepEqual(see(s, screen, 30_000), [NOTHING, null], screen);
  }
});

test('F13: a menu that the conversation can have written is told to nobody, where no prompt box is drawn and no rule stands above it, as where the whole conversation is shown; nobody\'s prompt is typed there all the same', async (t) => {
  // Drawn by hand: that view (ctrl+o) was never recorded.
  const view = (menu: string) => `⏺ It asked:\r\n${menu}\r\n${rule}\r\n  Showing detailed transcript · ctrl+o to toggle`;
  for (const screen of [view('  ❯ 1. Yes\r\n    2. No'), view('  ❯ No\r\n    Yes\r\n\r\n  enter to confirm · esc to cancel')]) {
    const s = new Stands(), w = typed(t);
    see(s, screen, 10_000);
    assert.deepEqual(see(s, screen, 30_000), [NOTHING, null], screen);
    await box(w);
    w.draw(screen);
    await refused(w.s.submit('please go on'), MENU_OPEN);
    assert.deepEqual(w.written, []);
  }
});

test('F13: what its turn does goes on under a question that stands there: a turn that ends beside it leaves it waiting, a permission is its card and its answer brings it back, and a node update still waits for the turn', async (t) => {
  const w = typed(t), real = Date.now;
  t.after(() => { Date.now = real; });
  const stood = async (screen: string) => { w.draw(screen); await sleep(300); const was = Date.now; Date.now = () => was() + STANDS_MS; w.draw(screen); };
  await box(w);
  w.hook('UserPromptSubmit', { prompt: 'go' });
  await stood(PICKER);
  await until(() => w.s.info.state === 'gate');
  assert.deepEqual([told(w), w.s.base.state], [['gate', 'other', false], 'busy']);
  await (w.s as unknown as { classify(): Promise<void> }).classify();
  assert.deepEqual([told(w), w.s.base.state], [['gate', 'other', false], 'busy'], 'looked at again');
  for (const [hook, more] of [['PreToolUse', ASKS], ['SessionStart', { source: 'compact' }]] as const) {
    w.hook(hook, more);
    assert.deepEqual([told(w), w.s.base.state], [['gate', 'other', false], 'busy'], `${hook}: a start's gate ends as a session starts, and this is none`);
  }
  w.hook('PermissionRequest', bash('ls'));
  assert.deepEqual([card(w), told(w)], [['awaiting-permission', 'ls'], ['awaiting-permission', null, false]], 'a card says more than that something is asked');
  w.draw(runs('ls'));
  await until(() => w.s.lastClass?.permission !== null);
  await w.s.answerPermission(1, w.s.info.pendingPermission!);
  w.hook('PostToolUse', bash('ls'));
  await until(() => w.s.info.state === 'busy');
  await stood(CD);
  await until(() => w.s.info.state === 'gate');
  w.hook('Stop', { last_assistant_message: 'done' });
  assert.deepEqual([told(w), w.s.base.state, w.s.info.lastMessage], [['gate', 'trust', true], 'idle', 'done']);
  await box(w);
  await until(() => w.s.info.state === 'idle');
  assert.deepEqual(told(w), ['idle', null, false]);
});

test('F13: a question that a start opens and Fleet does not know is told too; a menu over a session that is out of usage is not: that is what it waits for', async (t) => {
  const [starts, limited] = [typed(t), typed(t)], real = Date.now;
  await starts.s.stop({ replacing: true });
  starts.s.start(true); // its start hook did not come yet
  limited.s.markLimited('Usage limit reached');
  assert.deepEqual([told(starts), told(limited)], [['spawning', null, false], ['limited', null, false]]);
  for (const w of [starts, limited]) w.draw(KEY);
  await until(() => [starts, limited].every((w) => w.s.lastClass?.offer === true));
  Date.now = () => real() + STANDS_MS;
  try { for (const w of [starts, limited]) w.draw(KEY); await until(() => starts.s.info.state === 'gate'); await sleep(300); } finally { Date.now = real; }
  assert.deepEqual([told(starts), starts.s.base.state, told(limited)], [['gate', 'other', false], 'spawning', ['limited', null, false]]);
  await box(starts);
  await until(() => starts.s.info.state === 'idle');
});

test('F13: a limit, an end and another start leave nothing of it behind', async (t) => {
  for (const over of ['limited', 'exited', 'spawning'] as const) {
    const w = typed(t), real = Date.now;
    await box(w);
    w.draw(CD);
    await until(() => w.s.lastClass?.trusts === true);
    Date.now = () => real() + STANDS_MS;
    w.draw(CD);
    await until(() => w.s.info.state === 'gate');
    Date.now = real;
    assert.equal(w.s.info.otherFolder, true);
    if (over === 'limited') w.s.markLimited('Usage limit reached');
    else await w.s.stop({ replacing: over === 'spawning' });
    if (over === 'spawning') w.s.start(true);
    assert.deepEqual(told(w), [over, null, false]);
    if (over === 'spawning') { w.hook('SessionStart'); assert.deepEqual(told(w), ['idle', null, false]); }
  }
});

test('F14: nobody\'s prompt is typed at an open question whose options bear no number: its Enter would take the marked one; it says where that is answered, and an Enter on its way waits', async (t) => {
  const [w, v] = [typed(t), typed(t)];
  await Promise.all([box(w), box(v)]);
  w.draw(KEY);
  for (const wait of [true, false]) await refused(w.s.submit('please go on', { wait }), MENU_OPEN);
  await refused(w.s.submit('go on', { hers: true, wait: false }), /^It shows a menu or a question of its own/);
  await refused(w.s.hers.type(KEYS.enter), /^It shows a menu or a question of its own/);
  assert.deepEqual(w.written, []);
  const sent = v.s.submit('please go on');
  await until(() => v.written.length > 0);
  v.draw(KEY);
  assert.deepEqual(await sent, { accepted: false, queued: true });
  await sleep(500);
  assert.deepEqual(v.written, [bracketedPaste('please go on')]);
  v.draw(holds('please go on'));
  await until(() => v.enters() > 0);
  assert.equal(v.enters(), 1);
});

test('F27: a key typed in the very moment a dialog appears, before the node has read it, holds the yes that follows, for as long as one typed later does; not one that sent a prompt before it', async (t) => {
  const [w, v] = [typed(t), typed(t)];
  await Promise.all([box(w), box(v)]);
  w.hook('PermissionRequest', ASKS);
  w.draw(dialog('Do you want to create x.txt?'));
  w.s.write('1', { human: true }); // the test's own claude takes it: the next question's dialog is drawn in its place
  w.draw(dialog('Do you want to create x.txt?'));
  await menu(w);
  await refused(w.s.answerPermission(1, w.s.info.pendingPermission!), /^It was given keys that can have answered this a moment ago/);
  assert.deepEqual(w.written, ['1']);
  await w.s.answerPermission(3, w.s.info.pendingPermission!);
  assert.deepEqual(w.written, ['1', '2'], 'a no allows nothing, and goes');
  v.s.write(`write it${KEYS.enter}`, { human: true });
  await sleep(400);
  await box(v);
  v.draw(BOX.replace('❯ ', '❯  '));
  await sleep(300); // the prompt box still stands after that key: it went there
  v.hook('PermissionRequest', ASKS);
  v.draw(dialog('Do you want to create x.txt?'));
  await menu(v);
  await v.s.answerPermission(1, v.s.info.pendingPermission!);
  assert.equal(v.written.at(-1), '1');
});
