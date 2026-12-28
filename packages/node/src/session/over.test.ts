// A question of Claude Code's own that stands over the prompt box (packages/claude classify.ts, `over`), drawn as 2.1.358 drew one once a turn had ended, its words made up: while it stands nobody's
// words and no answer go in, what waits goes in once it is gone, and the owner is told of it as of any question that only stands in the terminal. On a PTY that is none.
import assert from 'node:assert/strict';
import { bracketedPaste, KEYS, MENU_OPEN } from '@fleet/protocol';
import { sleep } from '../util.ts';
import { test } from './clock.testkit.ts';
import { TOOK } from './typing.ts';
import { answer, ASKS, asks, bash, BOX, CONNECTS, dialog, holds, menu, OVER, read, runs, typed, type Typed } from './typed.testkit.ts';

const MINUTE = 60_000, TASK = 'build the login page', IN = [bracketedPaste(TASK), KEYS.enter];
const draws = async (w: Typed, screen: string) => { w.draw(screen); await read(w); };
const told = (w: Typed) => [w.s.info.state, w.s.info.gate ?? null];
const QUEUED = holds('\x1b[7mP\x1b[27m\x1b[38;2;95;95;95mress up to edit queued messages\x1b[39m');
const unsent = (w: Typed) => w.events.filter((e) => e.kind === 'session.submit.undelivered').map((e) => e.data.reason);
/** Pastes TASK, as `only` says; `screen` is drawn as it is pasted, before its Enter. */
const meets = async (w: Typed, screen: string, only: Parameters<Typed['s']['submit']>[1] = {}) => {
  await draws(w, BOX);
  const sent = w.s.submit(TASK, only), n = w.written.length;
  while (w.written.length === n) await sleep(10);
  w.draw(screen);
  return sent;
};
const settle = <T>(p: Promise<T>) => p.then((v) => v, (e: Error) => e.message);

test('it is told once it stood a few seconds, as a question in its terminal, and is over as it is gone', async (t) => {
  const w = typed(t);
  await draws(w, BOX);
  await draws(w, OVER);
  assert.deepEqual([w.s.lastClass?.over, w.s.lastClass?.box], [true, false]);
  await sleep(4000);
  assert.deepEqual(told(w), ['idle', null], 'one that is answered at once is told to nobody');
  await sleep(2000);
  assert.deepEqual(told(w), ['gate', 'other']);
  await sleep(10 * MINUTE);
  assert.deepEqual([told(w), w.written], [['gate', 'other'], []], 'Fleet picks none by itself, however long it stands');
  await draws(w, BOX);
  assert.deepEqual(told(w), ['idle', null]);
});

test('nobody\'s words are typed while it stands, told of already or not: the owner\'s, the supervisor\'s, a note of Fleet\'s, nor keys of hers but Esc', async (t) => {
  const w = typed(t);
  await draws(w, BOX);
  await draws(w, OVER);
  for (const seconds of [0, 10]) {
    await sleep(seconds * 1000);
    assert.equal(await settle(w.s.submit('go on')), MENU_OPEN);
    assert.match(String(await settle(w.s.submit('go on', { hers: true, wait: false }))), /^It shows a menu or a question of its own/);
    assert.match(String(await settle(w.s.submit('a note', { emptyBox: true, wait: false }))), /^it is not idle (\(gate\))$|its prompt box is not drawn/);
    for (const key of ['1', KEYS.enter, 'x']) assert.match(String(await settle(w.s.hers.type(key))), /^It shows a menu or a question of its own/, JSON.stringify(key));
  }
  assert.deepEqual(w.written, []);
  await draws(w, BOX);
  const sent = w.s.submit('go on');
  await sleep(1000);
  assert.equal(w.written[0], bracketedPaste('go on'));
  w.hook('UserPromptSubmit', { prompt: 'go on' });
  await sent;
});

test('what waits goes in once it is gone: a first prompt, hers and the owner\'s, and an Enter whose words were pasted as it came', async (t) => {
  for (const hers of [true, false]) {
    const w = typed(t, true), sent = w.s.promptWhenReady(TASK, hers);
    await draws(w, OVER);
    await sleep(6 * MINUTE);
    assert.deepEqual([told(w), w.written], [['gate', 'other'], []]);
    await draws(w, BOX);
    await sent;
    assert.deepEqual(w.written, IN);
  }
  const v = typed(t);
  assert.deepEqual(await meets(v, holds(TASK, OVER)), { accepted: false, queued: true }, 'the box under it shows them');
  await sleep(MINUTE);
  assert.equal(v.enters(), 0, 'an Enter would take the marked one');
  await draws(v, BOX);
  await sleep(1000);
  assert.equal(v.enters(), 0, 'the box can be drawn before the words in it');
  await draws(v, holds(TASK));
  await sleep(5000);
  assert.deepEqual([v.written, unsent(v)], [IN, []]);
});

test('words pasted as it comes that the box under it does not show are given back with why, whoever sent them, and no Enter of theirs is held; sent again once it is gone they go in, once', async (t) => {
  for (const only of [{}, { hers: true }, { alone: true }, { emptyBox: true, wait: false }]) {
    const w = typed(t), what = JSON.stringify(only);
    assert.deepEqual(await meets(w, OVER, only), { accepted: false, reason: TOOK }, what);
    assert.deepEqual([w.enters(), unsent(w)], [0, [TOOK]], what);
    await draws(w, BOX);
    await sleep(MINUTE);
    assert.deepEqual(w.written, IN.slice(0, 1), 'nothing waits there to be sent');
    const again = w.s.submit(TASK, only);
    await sleep(6000);
    w.hook('UserPromptSubmit', { prompt: TASK });
    assert.deepEqual([await again, w.written.slice(1, 3)], [{ accepted: true }, IN], what);
  }
  const late = typed(t), sent = meets(late, OVER);
  await sleep(1500);
  late.draw(holds(TASK, OVER));
  assert.deepEqual([await sent, unsent(late)], [{ accepted: false, queued: true }, []], 'a loaded machine draws them late');
});

test('a held Enter is pressed into no box without the words: they are told as undelivered, unless somebody\'s own Enter sent them', async (t) => {
  for (const [what, back, told] of [
    ['gone with the question', () => undefined, [/came back without the words/]],
    ['sent by the owner', (w: Typed) => w.hook('UserPromptSubmit', { prompt: TASK }), []],
    ['sent by the owner into its queue', (w: Typed) => { w.s.write(KEYS.enter, { human: true }); w.draw(QUEUED); }, []],
  ] as const) for (const only of [{}, { emptyBox: true, wait: false }]) {
    const w = typed(t);
    assert.deepEqual(await meets(w, holds(TASK, OVER), only), { accepted: false, queued: true });
    await draws(w, BOX);
    back(w);
    await sleep(10_000);
    assert.equal(w.written.filter((x) => x !== KEYS.enter).length, 1, what);
    assert.equal(w.enters(), what.endsWith('queue') ? 1 : 0, `${what}: none but the owner's`);
    assert.equal(unsent(w).length, told.length, `${what}: ${unsent(w)}`);
    told.forEach((r, i) => assert.match(String(unsent(w)[i]), r));
  }
});

test('a held Enter is pressed into no frame that is half drawn: it waits until that is whole, for as long as it waits for the box', async (t) => {
  for (const [then, told] of [[holds(TASK), []], [BOX, [/came back without the words/]], [null, [/was not seen again for 10 minutes/]]] as const) {
    const w = typed(t);
    assert.deepEqual(await meets(w, holds(TASK, OVER)), { accepted: false, queued: true });
    w.draw(`\x1b[?2026h${BOX}`);
    await sleep(5000);
    assert.deepEqual([w.enters(), unsent(w)], [0, []]);
    if (then) w.draw(`${then}\x1b[?2026l`);
    await sleep(then ? 5000 : 11 * MINUTE);
    assert.deepEqual([w.enters(), unsent(w).length], [then === BOX || !then ? 0 : 1, told.length], String(unsent(w)));
    told.forEach((r, i) => assert.match(String(unsent(w)[i]), r));
  }
});

/** The owner types this at the terminal, a key at a time, each drawn in the prompt box of `screen` as it comes. */
const types = async (w: Typed, words: string, screen = BOX) => { for (let i = 1; i <= words.length; i++) { w.s.write(words[i - 1], { human: true }); await draws(w, holds(words.slice(0, i), screen)); } };

test('what the owner types into a box that came back without their prompt is never sent as that prompt, however soon they type; they are told that it is gone', async (t) => {
  for (const only of [{}, { emptyBox: true, wait: false }]) for (const after of [0, 100, 500, 1500, 2500, 5000]) {
    const w = typed(t), what = `${after} ms, ${JSON.stringify(only)}`;
    assert.deepEqual(await meets(w, dialog('Do you want to proceed?'), only), { accepted: false, queued: true }, what);
    w.s.write('1', { human: true }); // its answer, which draws the box again, empty
    await read(w);
    await sleep(after);
    await types(w, 'do not');
    await sleep(10_000);
    assert.deepEqual(w.written, [bracketedPaste(TASK), '1', ...'do not'], what);
    assert.equal(unsent(w).length, 1, what);
    assert.match(String(unsent(w)), after < 5000 ? /did not show the words then/ : /came back without the words/, what);
    // Sent into the queue by them, it is theirs alone: that hint says nothing of the prompt.
    const q = typed(t);
    await meets(q, dialog('Do you want to proceed?'), only);
    q.s.write('1', { human: true });
    await read(q);
    await types(q, 'stop');
    q.s.write(KEYS.enter, { human: true });
    await draws(q, QUEUED);
    await sleep(10_000);
    assert.match(String(unsent(q)), /came back without the words/, what);
  }
  // Behind words that stand there a key of theirs joins them, as at any prompt.
  const v = typed(t);
  await meets(v, dialog('Do you want to proceed?'));
  v.s.write('1', { human: true });
  await draws(v, holds(TASK));
  v.s.write('!', { human: true });
  await draws(v, holds(`${TASK}!`));
  await sleep(5000);
  assert.deepEqual([v.written, unsent(v)], [[bracketedPaste(TASK), '1', '!', KEYS.enter], []]);
});

test('a letter that comes as the box is only half drawn counts as typed into one without the prompt: alone in it, it is not sent', async (t) => {
  const w = typed(t);
  await meets(w, dialog('Do you want to proceed?'));
  w.s.write('1', { human: true });
  w.draw(`\x1b[?2026h${BOX}`);
  await w.s.screen();
  w.s.write('d', { human: true });
  w.draw(`${holds('d')}\x1b[?2026l`);
  await sleep(10_000);
  assert.deepEqual(w.written, [bracketedPaste(TASK), '1', 'd']);
  assert.match(String(unsent(w)), /did not show the words then/);
  // A question drawn anew, half of it, as its answer comes: that is no word in the box, where the prompt does stand.
  const v = typed(t);
  await meets(v, dialog('Do you want to proceed?'));
  v.draw(`\x1b[?2026h${dialog('Do you want to proceed?')}`);
  await v.s.screen();
  v.s.write('1', { human: true });
  v.draw(`${holds(TASK)}\x1b[?2026l`);
  await sleep(10_000);
  assert.deepEqual([v.written, unsent(v)], [[bracketedPaste(TASK), '1', KEYS.enter], []]);
});

test('an Esc writes nothing: words that the box shows only after one that took the offer away are the prompt, and go in', async (t) => {
  for (const only of [{}, { emptyBox: true, wait: false }]) for (const late of [0, 700]) {
    const w = typed(t), what = `${JSON.stringify(only)}, ${late} ms later`, sent = meets(w, OVER, only);
    await sleep(800); // the box under the offer shows none of them yet
    w.s.write(KEYS.esc, { human: true });
    await sleep(late);
    await draws(w, holds(TASK));
    await sleep(10_000);
    assert.deepEqual([await sent, w.written, unsent(w)], [{ accepted: false, queued: true }, [bracketedPaste(TASK), KEYS.esc, KEYS.enter], []], what);
  }
});

test('nor is what they type under an offer that took it: the words are given back at once, with what stands there now', async (t) => {
  for (const only of [{}, { hers: true }, { alone: true }, { emptyBox: true, wait: false }] as Array<{ hers?: true; alone?: true }>) for (const after of [400, 1500]) {
    const w = typed(t), what = `${after} ms, ${JSON.stringify(only)}`, sent = meets(w, OVER, only);
    await sleep(after);
    await types(w, 'do n', OVER);
    const { reason, ...told } = await sent;
    assert.deepEqual([told, unsent(w)], [{ accepted: false }, [reason]], what);
    assert.match(String(reason), only.hers || only.alone ? /^somebody typed into its prompt box before .*: what stands there now has to be sent or cleared/ : /did not show the words then: what stands there now has to be sent or cleared/, what);
    await draws(w, holds('do not del'));
    await sleep(10_000);
    assert.equal(w.enters(), 0, what);
  }
});

test('the hint of the queue in the box under it is no word of theirs: what it took is given back beside a message that waits', async (t) => {
  const w = typed(t);
  assert.deepEqual(await meets(w, OVER.replace(BOX, () => QUEUED)), { accepted: false, reason: TOOK });
  assert.equal(w.enters(), 0);
});

test('words that are gone are told so beside the hint of another message in the queue, where a handoff takes that claude, and where the owner typed as it came', async (t) => {
  const w = typed(t);
  await meets(w, holds(TASK, OVER));
  await draws(w, QUEUED);
  await sleep(5000);
  assert.match(String(unsent(w)), /came back without the words/, 'nobody typed there: that message is not these');
  const moved = typed(t), sent = meets(moved, OVER);
  await sleep(1000);
  moved.s.handingOff = true;
  assert.deepEqual(await sent, { accepted: false, cut: true });
  const v = typed(t), hers = meets(v, OVER, { hers: true });
  while (!v.written.length) await sleep(10);
  await draws(v, OVER);
  v.s.write('x', { human: true });
  assert.match(String((await hers).reason), /that box is empty now/);
});

test('a key the owner types while it stands keeps the Enter of the supervisor\'s words, and of Fleet\'s own, from being pressed: what they typed can stand beside them', async (t) => {
  for (const only of [{ hers: true }, { alone: true }]) {
    const w = typed(t);
    assert.deepEqual(await meets(w, holds(TASK, OVER), only), { accepted: false, queued: true });
    w.s.write('x', { human: true });
    await draws(w, holds(`${TASK}x`));
    await sleep(10_000);
    assert.equal(w.enters(), 0);
    assert.match(String(unsent(w)), /^somebody typed into its prompt box before/);
    // Their Enter takes what is marked there, and a turn begins: it sent nothing of the words, which are gone.
    const v = typed(t);
    assert.deepEqual(await meets(v, holds(TASK, OVER), only), { accepted: false, queued: true });
    v.s.write(KEYS.enter, { human: true });
    v.hook('UserPromptSubmit', { prompt: 'what they chose there' });
    await draws(v, BOX);
    await sleep(10_000);
    assert.match(String(unsent(v)), /that box is empty now/, 'not said to wait in its queue');
  }
});

test('an Esc that takes it away, the supervisor\'s, Fleet\'s or the owner\'s, is no word typed behind the supervisor\'s that wait under it: their Enter goes in as the box is back; not while a turn runs, by its spinner or by its hooks alone, also one that waits at a permission, which it stops', async (t) => {
  const escs: Array<[string, (w: Typed) => unknown]> = [['hers', (w) => w.s.hers.type(KEYS.esc)], ['the page\'s', (w) => w.s.interrupt()], ['the owner\'s', (w) => w.s.write(KEYS.esc, { human: true })]];
  // By its hooks alone: also once the offer is told of, which is then the state that is told in the place of «busy».
  const turns: Array<[string, spinner: boolean, hook: boolean, seconds: number, waits?: true]> = [['at rest', false, false, 0], ['at rest, told of', false, false, 10], ['at work, by its spinner', true, false, 0], ['at work, by its hooks', false, true, 0], ['at work, by its hooks, told of', false, true, 10], ['at a permission', false, true, 0, true]];
  for (const only of [{ hers: true }, { alone: true }]) for (const [whose, esc] of escs) for (const [turn, spinner, hook, seconds, waits] of turns) {
    const w = typed(t), what = `${whose}, ${JSON.stringify(only)}, ${turn}`, over = spinner ? OVER.replace('✻ Baked for 3s', '✻ Baking… (3s · esc to interrupt)') : OVER, works = spinner || hook;
    if (hook) w.hook('UserPromptSubmit', { prompt: 'an earlier one' });
    assert.deepEqual(await meets(w, holds(TASK, over), only), { accepted: false, queued: true }, what);
    if (waits) w.hook('PermissionRequest', bash('ls'));
    await sleep(seconds * 1000);
    const turned = waits ? 'awaiting-permission' : hook ? 'busy' : 'idle';
    assert.deepEqual([w.s.lastClass?.busy, w.s.base.state, w.s.info.state], [spinner, turned, seconds ? 'gate' : turned], what);
    await esc(w);
    await draws(w, holds(TASK));
    await sleep(10_000);
    assert.equal(w.enters(), works ? 0 : 1, what);
    assert.match(String(unsent(w)), works ? /^somebody typed into its prompt box before/ : /^$/, what);
  }
});

for (const only of [{ hers: true }, { alone: true }]) test(`nor where it is told to be at rest by its screen alone: a turn that no hook ended can still wait at a permission whose dialog never came, or work with its spinner off the screen, however long ago that was; once a hook ended it, or another claude runs, their Enter goes in (${Object.keys(only)[0]})`, async (t) => {
  const escs: Array<(w: Typed) => unknown> = [(w) => w.s.hers.type(KEYS.esc), (w) => w.s.interrupt(), (w) => w.s.write(KEYS.esc, { human: true })];
  const nothing = () => {}, begins = (w: Typed) => w.hook('UserPromptSubmit', { prompt: 'an earlier one' });
  /** Claude Code sends a Notification behind a permission it asks for: that one says nothing of the turn. */
  const waits = (w: Typed) => { w.hook('PermissionRequest', bash('ls')); w.hook('Notification', { notification_type: 'permission_prompt' }); };
  const answered = async (w: Typed) => { begins(w); waits(w); await draws(w, runs('ls')); w.s.write('1', { human: true }); await read(w); await sleep(3000); };
  /** Its prompt's hook was lost: a call's alone told of the turn, and none tells of the sandbox's question. */
  const called = async (w: Typed) => { w.hook('PreToolUse', bash('ls')); await draws(w, CONNECTS); await sleep(3000); w.s.write('1', { human: true }); await read(w); await sleep(3000); };
  const another = async (w: Typed) => { begins(w); waits(w); await w.s.stop(); w.s.start(true); w.hook('SessionStart'); await draws(w, BOX); };
  const turns: Array<[string, before: (w: Typed) => unknown, under: (w: Typed) => unknown, open: boolean]> = [
    ['at a permission, a while later', begins, waits, true], ['at one that alone told of the turn', nothing, waits, true], ['at what the owner allowed in the terminal', answered, nothing, true], ['told of by a call alone, behind the sandbox\'s question', called, nothing, true],
    ['ended beside the permission', begins, (w) => { waits(w); w.hook('Stop'); }, false], ['ended', (w) => { begins(w); w.hook('Stop'); }, nothing, false], ['of a claude that is gone', another, nothing, false],
  ];
  for (const [i, esc] of escs.entries()) for (const [turn, before, under, open] of turns) {
    const w = typed(t), what = `${i}, ${turn}`;
    await before(w);
    assert.deepEqual(await meets(w, holds(TASK, OVER), only), { accepted: false, queued: true }, what);
    await under(w);
    await sleep(10_000);
    assert.deepEqual([w.s.lastClass?.busy, w.s.base.state, w.s.info.state], [false, 'idle', 'gate'], what);
    await esc(w);
    await draws(w, holds(open ? `fix the tests ${TASK}` : TASK));
    await sleep(10_000);
    assert.equal(w.enters(), open ? 0 : 1, what);
    assert.match(String(unsent(w)), open ? /^somebody typed into its prompt box before/ : /^$/, what);
  }
});

test('nor does an Esc of the supervisor\'s behind keys of hers in the box leave what stands there hers while no hook ended the turn: it can bring an earlier message back in front of them', async (t) => {
  for (const ended of [false, true]) {
    const w = typed(t);
    await draws(w, BOX);
    w.hook('UserPromptSubmit', { prompt: 'an earlier one' });
    await w.s.hers.type('/mod');
    await draws(w, holds('/mod'));
    w.hook('PermissionRequest', bash('ls'));
    if (ended) w.hook('Stop');
    await sleep(10_000);
    assert.deepEqual([w.s.lastClass?.busy, w.s.info.state], [false, 'idle']);
    await w.s.hers.type(KEYS.esc);
    await draws(w, holds(ended ? '/mod' : 'fix the tests /mod'));
    assert.match(String(await settle(w.s.hers.type(`el${KEYS.enter}`))), ended ? /^undefined$/ : /^It has words in its prompt box that are not part of this/);
    assert.deepEqual(w.written, ['/mod', KEYS.esc, ...(ended ? [`el${KEYS.enter}`] : [])]);
  }
});

test('no answer to a permission goes to it: one whose dialog it proves gone is over, and one whose dialog did not come yet types nothing', async (t) => {
  const w = typed(t);
  await draws(w, BOX);
  w.hook('PermissionRequest', bash('ls'));
  w.draw(runs('ls'));
  await asks(w, 'ls');
  await menu(w);
  await draws(w, OVER);
  for (const choice of [1, 2, 3]) assert.equal(typeof await settle(answer(w, choice)), 'string', `${choice}`);
  await sleep(2000);
  assert.equal(w.s.info.pendingPermission ?? null, null, 'as at the prompt box, it is over');
  w.hook('PermissionRequest', ASKS);
  const { questions } = w.s as unknown as { questions: { refusesAnswer(asked: undefined, now: number, no: boolean): string | null } };
  for (const no of [true, false]) assert.notEqual(questions.refusesAnswer(undefined, Date.now(), no), null, 'at once, while its own dialog can still come');
  for (const choice of [1, 2, 3]) assert.equal(typeof await settle(answer(w, choice)), 'string', `${choice}`);
  assert.deepEqual(w.written, []);
  w.draw(dialog('Do you want to create x.txt?'));
  await menu(w);
  await answer(w, 1);
  assert.deepEqual(w.written, ['1'], 'its own dialog takes it');
});

test('at a start it is told over the start, which ends with the box', async (t) => {
  const w = typed(t);
  w.s.set({ state: 'spawning' });
  await draws(w, OVER);
  await sleep(6000);
  assert.deepEqual([told(w), w.s.base.state], [['gate', 'other'], 'spawning']);
  await draws(w, BOX);
  assert.deepEqual(told(w), ['idle', null]);
});
