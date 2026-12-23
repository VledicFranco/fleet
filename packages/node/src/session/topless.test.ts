// A dialog that is not all on the screen: its top is above it, or comes into view as the terminal gets another size. What little is seen of it must
// neither give it to another question nor take it from its own.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyScreen } from '@fleet/claude';
import type { SessionInfo } from '@fleet/protocol';
import { sleep } from '../util.ts';
import { DIALOG_GONE_MS, HOOK_GIVEN_MS, Questions } from './questions.ts';
import { hookOutcome } from './signals.ts';
import { answer, asks, bash, BOX, card, CONNECTS, menu, PAY, PLANNED, plans, read, resized, RM, runs, tall, typed, until, uses, whole } from './typed.testkit.ts';

const paid = JSON.stringify(PAY.tool_input);

// Side by side: each test has a session of its own and spends its time waiting.
describe('a dialog that is not all on the screen', { concurrency: 8 }, () => {
test('a dialog whose top comes into view only later, as in a terminal that grows, is still its question\'s', async (t) => {
  const long = Array.from({ length: 120 }, (_, i) => `echo "line ${i} of a file that is written as a heredoc"`).join('\n'), mail = { tool_name: 'mcp__mail__send', tool_input: { to: 'Ana', body: long } };
  const all: Array<[object, string]> = [[PLANNED, plans('Fill the table')], [bash(long), runs(`${long.split('\n').slice(0, 8).join('\n')}\n…`)], [mail, uses(`mail - Send (MCP)(to: "Ana", body: "${long.slice(0, 40).replaceAll('"', '\\"')}…")`)]];
  for (const [call, screen] of all) for (const rows of [6, 7, 9]) for (const late of [false, true]) {
    const w = typed(t);
    w.s.resize(100, rows);
    if (late) { w.draw(screen); await menu(w); }
    w.hook('PermissionRequest', call);
    if (!late) { w.draw(screen); await menu(w); }
    const said = card(w);
    assert.equal(w.s.lastClass?.dialog.text, '');
    resized(w, 30);
    w.draw(screen);
    await until(() => w.s.lastClass?.dialog.text !== '');
    await sleep(150);
    assert.deepEqual(card(w), said);
    await answer(w, 1);
    assert.equal(w.written.length, 1);
  }
});

test('a dialog that is drawn shorter, taller or with an explanation is not the other question\'s, which waits: no answer to that one goes into it', async (t) => {
  const status = { tool_name: 'mcp__git__status', tool_input: {} }, explained = runs('rm -rf build').replace('\r\n\r\n Do you', '\r\n\r\n It removes\r\n the folder\r\n that the build\r\n made\r\n\r\n Do you');
  for (const [first, screen, other, from, to, then] of [[RM, runs('rm -rf build'), bash('npm test'), 30, 7, null], [RM, runs('rm -rf build'), bash('npm test'), 30, 5, null], [status, uses('git - Status (MCP)()'), RM, 7, 9, null], [RM, runs('rm -rf build'), bash('npm test'), 11, 11, explained]] as const) {
    const w = typed(t);
    w.s.resize(100, from);
    w.hook('PermissionRequest', first);
    w.draw(screen);
    await menu(w);
    const said = card(w);
    w.hook('PermissionRequest', other);
    if (from !== to) resized(w, to);
    w.draw(then ?? screen);
    await read(w);
    assert.equal(w.s.lastClass?.dialog.text, '');
    for (const choice of [1, 3]) await assert.rejects(answer(w, choice), /^Error: It asks for more than one thing at once/, `${from} to ${to}`);
    assert.deepEqual([card(w), w.written], [said, []]);
    resized(w, 30);
    w.draw(screen);
    await read(w);
    assert.deepEqual(card(w), said);
    await answer(w, 1);
    assert.deepEqual(w.written, ['1'], 'all of it is on the screen again');
  }
});

test('after a yes the next dialog of the same tool is not taken for the one that was answered, though only its end is on the screen and both end alike: it is asked once that call has ended', async (t) => {
  const pays = (to: string) => uses(`bank - Pay (MCP)(to: "${to}")\nPays from the account that the house has`), bob = { ...PAY, tool_input: { to: 'Bob' } };
  for (const [late, sized] of [[false, false], [false, true], [true, false]] as const) {
    const w = typed(t);
    w.hook('PermissionRequest', PAY);
    w.draw(pays('Ana'));
    await menu(w);
    if (!late) w.hook('PermissionRequest', bob);
    await answer(w, 1);
    if (sized) resized(w, 8);
    w.draw(tall(pays('Bob'), 8));
    await until(() => w.s.lastClass?.menu === true && w.s.lastClass.dialog.text === '');
    // Nothing on it says that it is not the first one, whose key was lost.
    for (const choice of [1, 3]) await assert.rejects(answer(w, choice), late ? /^Error: It asks for nothing now/ : /^Error: It asks for more than one thing at once/);
    if (!late) assert.equal(card(w)[1], '{"to":"Bob"}', 'the card is the one that waits');
    w.hook('PostToolUse', PAY);
    if (late) { await until(() => card(w)[1] === 'Do you want to proceed?'); w.hook('PermissionRequest', bob); }
    await asks(w, '{"to":"Bob"}');
    await answer(w, 3);
    assert.deepEqual(w.written, ['1', '3']);
  }
});

test('a question that shrank to its end is not the next one, which ends alike, once that one is drawn in full', async (t) => {
  const w = typed(t), steps = '\nThen check it\nand write it down\nand tell the others';
  w.hook('PermissionRequest', { ...PLANNED, tool_input: { plan: `Fill the table${steps}` } });
  w.draw(plans(`Fill the table${steps}`));
  await menu(w);
  w.s.resize(100, 11);
  w.draw(plans(`Fill the table${steps}`));
  await until(() => w.s.lastClass?.dialog.text === '');
  await sleep(3100); // Claude Code has long drawn it anew
  w.draw(tall(plans(`Empty the table${steps}`), 10));
  await read(w);
  w.s.resize(100, 30);
  w.draw(plans(`Empty the table${steps}`));
  await until(() => w.s.lastClass?.dialog.text !== '');
  await sleep(150);
  await assert.rejects(answer(w, 1), /^Error: It asks for more than one thing at once/);
  assert.deepEqual(w.written, []);
});

test('a question whose dialog was seen without its top takes no yes to the next one, whose hook is late: only the end of the very same dialog is its', async (t) => {
  const balance = { tool_name: 'mcp__bank__balance', tool_input: { of: 'Ana' } }, list = { tool_name: 'mcp__bank__list_accounts', tool_input: {} }, build = 'cd /w/project && node build.mjs', wipe = 'cd /w/project && rm -rf data';
  const pay = uses('bank - Pay (MCP)(to: "Ana", amount: 900)'), shell = (c: string) => whole('Shell', `$ ${c}`, '', 'Do you want to proceed?', ['Yes', 'No']);
  const all: Array<[object, string, string]> = [
    [balance, uses('bank - Balance (MCP)(of: "Ana")'), pay], [list, uses('bank - List accounts (MCP)()'), pay], [bash(build), runs(build), runs(wipe, 'Clears it')], [PLANNED, plans('Fill the table'), plans('Empty the table')],
  ];
  for (const [call, screen, next] of all) for (const lines of [7, 9, Infinity]) for (const top of [Infinity, 9]) {
    const w = typed(t);
    w.hook('PermissionRequest', call);
    w.draw(tall(screen, lines));
    await menu(w);
    w.draw(tall(next, top)); // answered in the terminal
    await read(w);
    await assert.rejects(answer(w, 1), /^Error: It asks for more than one thing at once/, `${lines} then ${top}`);
    assert.deepEqual(w.written, []);
  }
  const w = typed(t);
  w.hook('PermissionRequest', bash(build));
  w.draw(shell(build));
  await menu(w);
  w.draw(shell(wipe));
  await read(w);
  await assert.rejects(answer(w, 1), /^Error: It asks for more than one thing at once/);
  assert.deepEqual(w.written, []);
});

test('a question seen without its top and answered in the terminal is not the card again, and is not in the way of the next one of its tool', async (t) => {
  const note = (s: string) => `git commit -m "$(cat <<'EOF'\n${s}\nEOF\n)"`, long = note(Array.from({ length: 40 }, (_, i) => `- change ${i}`).join('\n'));
  for (const [next, about] of [['npm install', 'Installs'], ['git commit -m "two"', 'Commits it']] as const) {
    const w = typed(t), cards: Array<string | null> = [];
    w.hook('PermissionRequest', bash(long, 'Commits all of it'));
    w.draw(tall(runs(long, 'Commits all of it'), 12));
    await menu(w);
    w.hook('PermissionRequest', bash(next, about));
    w.draw(runs(next, about));
    await asks(w, next);
    await answer(w, 1);
    for (let i = 0; i < 60; i++) { cards.push(card(w)[1]); await sleep(20); }
    assert.ok(!cards.includes(long), next);
    // What the sandbox asks for that command can be answered.
    w.draw(CONNECTS);
    await asks(w, 'example.com');
    await answer(w, 3);
    assert.deepEqual(w.written, ['1', '3']);
  }
});

test('a question that was taken for another one\'s dialog, of which only the end was on the screen, waits for its own', async (t) => {
  const FLOW = { tool_name: 'Workflow', tool_input: { script: 'export const meta = {}' } }, flow = whole('Run a dynamic workflow?', 'It will spin up several agents: 1. Review', '', '', ['Yes, run it', 'View raw script', 'No']);
  const w = typed(t), pays = uses('bank - Pay (MCP)(to: "Ana")\nPays the bills');
  w.hook('PermissionRequest', FLOW);
  w.draw(tall(pays, 8));
  await menu(w);
  w.hook('PermissionRequest', PAY); // late: it was this one's dialog
  await sleep(150);
  await assert.rejects(answer(w, 1), /^Error: It asks for more than one thing at once/);
  w.draw(pays);
  await asks(w, paid);
  await answer(w, 1);
  await until(() => w.s.lastClass?.box === true);
  await sleep(DIALOG_GONE_MS + 300); // longer than a question whose dialog was seen is still asked
  w.draw(flow);
  await asks(w, JSON.stringify(FLOW.tool_input));
  await answer(w, 1);
  assert.deepEqual(w.written, ['1', '1']);
});

test('a dialog that is taller than the screen is the only question there is', async (t) => {
  const w = typed(t);
  w.draw(tall(runs('npm test')));
  await asks(w, 'Do you want to proceed?');
  w.hook('PermissionRequest', bash('npm test'));
  assert.equal(card(w)[1], 'npm test', 'also where it was read before its hook came');
  await answer(w, 1);
  assert.deepEqual(w.written, ['1']);
});

test('A-23 AC-6: a command that is taller than the screen, answered and asked again, its dialog drawn before its hook: a yes read for the call that waits beside it is not typed into it', async (t) => {
  const long = Array.from({ length: 40 }, (_, i) => `echo "line ${i}" >> /srv/live.conf`).join('\n'), cut = tall(runs(long), 20);
  await Promise.all([1, 3].flatMap((first) => [600, 3000, null].map(async (hookAfter) => {
    const w = typed(t), says = `${first === 1 ? 'let run' : 'refused'}, its hook ${hookAfter ?? 'never'}`;
    w.draw(BOX);
    w.hook('PermissionRequest', bash(long));
    w.draw(cut);
    await menu(w);
    await answer(w, first);
    await until(() => w.s.lastClass?.box === true);
    if (first === 1) w.hook('PostToolUse', bash(long));
    await sleep(DIALOG_GONE_MS + 300);
    w.hook('PermissionRequest', bash('npm test'));
    await asks(w, 'npm test');
    const since = Date.now(); // before its dialog can be seen: what waits, waits from then
    w.draw(cut); // hookAfter null: that one's own, which looks the same as far as it is on the screen
    await menu(w);
    const yes = answer(w, 1).then(() => null, (e: Error) => e.message);
    if (hookAfter !== null) { await sleep(hookAfter); w.hook('PermissionRequest', bash(long)); }
    const why = await yes;
    if (hookAfter !== null) assert.deepEqual([/more than one thing at once/.test(why ?? ''), w.written], [true, [String(first)]], `${says}: ${why}`);
    else assert.deepEqual([why, w.written, Date.now() - since > HOOK_GIVEN_MS - 300], [null, [String(first), '1'], true], `${says}: it waited, and was typed`);
  })));
});

test('A-23 changes none of the owner\'s answers: their no is typed at once also where the top of the dialog is off the screen and a call before it is over', async (t) => {
  const w = typed(t);
  w.draw(BOX);
  w.hook('PermissionRequest', bash('npm run build'));
  w.draw(runs('npm run build'));
  await menu(w);
  await answer(w, 1);
  w.hook('PostToolUse', bash('npm run build'));
  await until(() => w.s.lastClass?.box === true);
  w.hook('PermissionRequest', bash('npm test'));
  w.draw(tall(runs('npm test')));
  await menu(w);
  const no = answer(w, 3);
  await until(() => w.written.length > 1, 2000);
  assert.deepEqual(w.written, ['1', '3'], 'at once, not after the 5 s in which a hook can come');
  await no;
});
});

// On its own, after the others: it replaces a method that the sessions of every test in this file share.
test('A-23 AC-6: an answer from a card and keys of the supervisor\'s are typed only once they waited and are looked at again: a dialog that came meanwhile, and can be another call\'s, takes neither', async (t) => {
  const { q, see, hook } = (() => {
    const q = new Questions(), T = Date.now(), hook = (ms: number, name: string, call: object) => q.hook(hookOutcome({ state: 'busy', limitHit: null } as SessionInfo, { hook_event_name: name, ...call })!, T + ms);
    return { q, hook, see: (ms: number, screen: string) => { q.see(classifyScreen(screen.replaceAll('\r', '')), T + ms); return { waits: q.settlesIn(T + ms), yes: q.refusesTyping(q.card!, T + ms), no: q.refusesTyping(q.card!, T + ms, true) }; } };
  })();
  hook(0, 'PermissionRequest', bash('npm run build'));
  see(100, runs('npm run build'));
  q.answer(true, Date.now());
  hook(300, 'PostToolUse', bash('npm run build'));
  hook(400, 'PermissionRequest', bash('npm test'));
  see(500, CONNECTS); // what the sandbox asks: an answer waits only for a hook that is on its way
  const then = see(700, tall(runs('npm run build')));
  assert.deepEqual([then.waits > 5000, /^It asks in a dialog that can be that of a call asked before/.test(then.yes ?? ''), then.no], [true, true, null]);
  // And that is what both ask as they type.
  const w = typed(t);
  w.draw(BOX);
  w.hook('PermissionRequest', bash('npm test'));
  w.draw(runs('npm test'));
  await menu(w);
  const looks = t.mock.method(Questions.prototype, 'refusesTyping', () => 'It is looked at again');
  for (const type of [() => answer(w, 1), () => answer(w, 3), () => w.s.hers.type('1', w.s.info.pendingPermission!)]) await assert.rejects(type(), /It is looked at again/);
  assert.deepEqual([w.written, looks.mock.calls.map((c) => c.arguments[2])], [[], [false, true, undefined]]);
});
