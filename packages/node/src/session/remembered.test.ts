// What Fleet keeps in mind (docs/spec.md «A question ends», «Several questions at once»): a call that is not asked any more, whose dialog can still
// come, for 10 minutes, and a hook that was lost, for as long. While it is, no other question is answered on a dialog that can be its. Pure: Questions on a
// clock the test moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyScreen } from '@fleet/claude';
import type { SessionInfo } from '@fleet/protocol';
import { DIALOG_GONE_MS, Questions } from './questions.ts';
import { hookOutcome } from './signals.ts';
import { bash, BOX, CONNECTS, creates, runs, tall, uses } from './typed.testkit.ts';

const T = Date.parse('2026-12-20T10:00:00.000Z');

/** Questions on a clock that the test moves: every call says how many ms after T it comes. */
function asked() {
  const q = new Questions();
  const event = (ms: number, more: Record<string, unknown>) => q.hook(hookOutcome({ state: 'busy', limitHit: null } as SessionInfo, more)!, T + ms);
  const hook = (ms: number, more: Record<string, unknown>) => event(ms, { hook_event_name: 'PermissionRequest', ...more });
  const see = (ms: number, screen: string) => q.see(classifyScreen(screen.replaceAll('\r', '')), T + ms);
  return { q, event, hook, see, no: (ms: number) => q.refusesAnswer(q.card ?? undefined, T + ms) };
}
const mcp = (tool_name: string, tool_input: object) => ({ tool_name, tool_input });
const ran = (call: Record<string, unknown>) => ({ hook_event_name: 'PostToolUse', ...call });
const write = (file_path: string, content = 'x') => ({ tool_name: 'Write', tool_input: { file_path, content } });
/** The prompt box under the spinner: Claude Code draws it while a call runs. */
const BUSY = `✻ Running… (12s · esc to interrupt)\n\n${'─'.repeat(60)}\n❯ \n${'─'.repeat(60)}\n  ? for shortcuts`;
test('a no, in the terminal or here, forgets nothing that was not drawn: while that is remembered, a dialog it could be is not answered for another call; another file is, and so is the same call asked again', () => {
  for (const how of ['the box stood', 'a prompt at once', 'answered here'] as const) {
    for (const later of ['/w/a.md', '/w/c.md', '/w/b/a.md']) {
      const a = asked(), name = later.split('/').at(-1)!;
      a.hook(0, bash('npm test'));
      a.hook(10, write('/w/b/a.md'));
      for (const ms of [100, 230]) a.see(ms, runs('npm test'));
      if (how === 'answered here') a.q.answer(false, T + 300);
      a.see(1000, BOX);
      if (how !== 'a prompt at once') a.see(1000 + DIALOG_GONE_MS, BOX);
      a.event(how === 'a prompt at once' ? 1100 : 2000, { hook_event_name: 'UserPromptSubmit', prompt: 'go on' });
      a.see(8000, BOX);
      a.hook(8100, write(later));
      for (const ms of [8200, 8330]) a.see(ms, creates(name, 'x'));
      const why = `${how}, ${later}`;
      if (later !== '/w/a.md') { assert.deepEqual([a.q.card?.summary, a.no(8330)], [later, null], why); continue; }
      assert.match(a.no(8330) ?? '', /keeps in mind/, why);
      // (Once that is let go, ten minutes on.)
      for (const ms of [11 * 60_000, 11 * 60_000 + 130]) a.see(ms, creates(name, 'x'));
      assert.deepEqual([a.q.card?.summary, a.no(11 * 60_000 + 130)], [later, null], `${why}, ten minutes on`);
    }
  }
});

test('a no in the terminal forgets nothing: where a call that was not drawn has its dialog come long after, another question that it could be is not answered on it', () => {
  // (After what the sandbox asks, after twins and after a command, the prompt box standing long enough for that call to leave.)
  for (const how of ['the sandbox', 'twins', 'a command'] as const) {
    const a = asked(), deploy = 'cd /w/shop\n\nnpm run deploy -- --prod';
    if (how === 'the sandbox') { a.see(50, CONNECTS); a.hook(60, bash(deploy, '')); for (const ms of [100, 230]) a.see(ms, CONNECTS); }
    else {
      a.hook(0, bash('npm test', 'Runs the tests'));
      if (how === 'twins') a.hook(5, { tool_name: 'Bash', tool_input: { command: 'npm test', description: 'Runs the tests', timeout: 600000 } });
      a.hook(10, bash(deploy, ''));
      for (const ms of [100, 230]) a.see(ms, runs('npm test', 'Runs the tests'));
    }
    for (const ms of [1000, 1000 + DIALOG_GONE_MS, 7800]) a.see(ms, BOX);
    a.hook(7900, bash('cd /w/shop', ''));
    for (const ms of [8000, 8130]) a.see(ms, runs(deploy, ''));
    assert.match(a.no(8130) ?? '', /keeps in mind/, how);
  }
});

test('twins said no to in the terminal are remembered: a later call that the dialog does not tell from them is not answered until they are let go, ten minutes on', () => {
  const twin = { tool_name: 'Bash', tool_input: { command: 'npm test', description: 'Runs the tests', timeout: 600000 } };
  for (const [first, second, drawn, later, again] of [
    [bash('npm test', 'Runs the tests'), twin, runs('npm test', 'Runs the tests'), bash('npm test', 'Runs the tests'), runs('npm test', 'Runs the tests')],
    [write('/w/b/a.md', 'one'), write('/w/b/a.md', 'two'), creates('b/a.md', 'one'), write('/w/a.md'), creates('a.md', 'x')],
  ] as const) {
    const a = asked(), what = 'file_path' in later.tool_input ? later.tool_input.file_path : later.tool_input.command;
    a.hook(0, first);
    a.hook(10, second);
    for (const ms of [100, 230]) a.see(ms, drawn);
    assert.notEqual(a.no(230), null, 'twins');
    for (const ms of [1000, 1000 + DIALOG_GONE_MS, 8000]) a.see(ms, BOX);
    a.hook(60_000, later);
    for (const ms of [60_100, 60_230]) a.see(ms, again);
    assert.match(a.no(60_230) ?? '', /keeps in mind/, `${what}, a minute on`);
    for (const ms of [11 * 60_000, 11 * 60_000 + 130]) a.see(ms, again);
    assert.deepEqual([a.q.card?.summary, a.no(11 * 60_000 + 130)], [what, null], `${what}, ten minutes on`);
  }
});

test('after a hook was lost no dialog is answered for ten minutes, not even the one that stood there then: the lost call\'s own can look just like it', () => {
  const pay = (amount: number) => mcp('mcp__bank__pay', { to: 'Ana', note: 'For the rent of the whole year and the deposit too', amount });
  const PAID = uses('bank - Pay (MCP)(to: "Ana", note: "For the rent of the whole year and the d…")'), deploy = 'cd /w/shop\n\nnpm run deploy -- --prod';
  for (const how of ['the one that stood', 'once that was answered here', 'after a spinner', 'without its top', 'a second loss'] as const) {
    const a = asked();
    if (how === 'without its top') { a.hook(0, bash('npm test')); for (const ms of [100, 400]) a.see(ms, tall(runs('npm test'), 7)); }
    else if (how === 'a second loss') { a.see(0, BOX); a.hook(10, bash('cd /w/shop', '')); }
    else { a.hook(0, pay(900)); for (const ms of [100, 230, 400]) a.see(ms, PAID); }
    if (how === 'once that was answered here') a.q.answer(true, T + 450);
    a.q.lost(T + 500);
    const then = how === 'without its top' ? tall(runs('npm run wipe'), 7) : how === 'a second loss' ? runs(deploy, '') : PAID;
    if (how === 'after a spinner') a.see(600, BUSY);
    for (const ms of [700, 830, 1100]) a.see(ms, then);
    if (how === 'a second loss') a.q.lost(T + 1200);
    for (const ms of [1300, 5900]) a.see(ms, then);
    assert.match(a.no(5900) ?? '', /^A hook did not reach Fleet/, how);
  }
  // Nor after the turn, when a background agent's dialog comes, or where the spinner is off a short screen: only ten minutes end it.
  const a = asked();
  a.hook(0, pay(900));
  for (const ms of [100, 230]) a.see(ms, PAID);
  a.q.lost(T + 300);
  a.see(1000, BOX);
  a.hook(1100, bash('npm run build'));
  for (const ms of [1200, 1330]) a.see(ms, runs('npm run build'));
  assert.match(a.no(1330) ?? '', /^A hook did not reach Fleet/, 'after the turn');
  a.see(2000, BOX);
  a.hook(600_400, bash('npm run lint'));
  for (const ms of [600_500, 600_630]) a.see(ms, runs('npm run lint'));
  assert.deepEqual([a.q.card?.summary, a.no(600_630)], ['npm run lint', null], 'ten minutes on');
});

test('one that left before its dialog came can still have it come late: a dialog without its top is not another waiting question\'s, one with its top is', () => {
  for (const top of [false, true]) {
    const a = asked(), push = runs('git push --force', 'Publishes the release');
    a.see(0, BOX);
    a.hook(10, bash('git push --force', 'Publishes the release'));
    for (const ms of [100, 6100]) a.see(ms, BOX);
    a.hook(6200, bash('npm test', 'Runs the tests'));
    const drawn = top ? runs('npm test', 'Runs the tests') : tall(push, 6);
    for (const ms of [6300, 6430]) a.see(ms, drawn);
    if (top) assert.deepEqual([a.q.card?.summary, a.no(6430)], ['npm test', null]);
    else assert.match(a.no(6430) ?? '', /keeps in mind/);
  }
});

test('a call that left before its dialog was known can have been let run in the terminal: the same call asked again is another question, which that one\'s end does not end', () => {
  const a = asked(), status = 'git status', push = 'git status\ngit push --force', again = 'git status\n\ngit push --force\n';
  // Two whose dialogs Fleet never knew (their top is never on the screen), each answered in the terminal.
  a.hook(0, bash(status, 'Shows the status'));
  a.hook(10, bash(push, 'Pushes it'));
  for (const [ms, drawn] of [[100, status], [1100, push]] as const) { a.see(ms, tall(runs(drawn, drawn === status ? 'Shows the status' : 'Pushes it'), 6)); a.see(ms + 130, tall(runs(drawn, drawn === status ? 'Shows the status' : 'Pushes it'), 6)); a.see(ms + 900, BOX); }
  a.see(8000, BOX);
  a.hook(8100, bash(again, 'Pushes it'));
  a.event(8110, ran(bash(status, 'Shows the status')));
  for (const ms of [8200, 8330]) a.see(ms, tall(runs(again, 'Pushes it'), 6));
  a.see(9000, BOX);
  // The second one is asked again, and the first call of it ends.
  a.hook(9100, bash(push, 'Pushes it'));
  a.event(9110, ran(bash(push, 'Pushes it')));
  for (const ms of [9200, 9330]) a.see(ms, tall(runs(push, 'Pushes it'), 6));
  assert.match(a.no(9330) ?? '', /more than one thing/);
});

test('the same call asked again just after its dialog came back is another question where the first one\'s dialog was known: that one ran, and its end leaves this one its card', () => {
  const a = asked();
  a.hook(0, bash('npm test'));
  for (const ms of [100, 230]) a.see(ms, runs('npm test'));
  // A yes in the terminal: the call runs under the spinner.
  for (const ms of [1000, 1800]) a.see(ms, BUSY);
  a.see(2000, runs('npm test'));
  a.hook(2100, bash('npm test'));
  a.event(2200, ran(bash('npm test')));
  for (const ms of [2300, 2430]) a.see(ms, runs('npm test'));
  assert.deepEqual([a.q.card?.summary, a.q.card?.at, a.no(2430)], ['npm test', new Date(T + 2100).toISOString(), null]);
});

test('the same call asked again while its dialog stands is another question: once the first one is over, a look-alike is not answered on the second one\'s dialog', () => {
  const wide = 'rm -rf ./dist /', narrow = 'rm -rf ./dist/';
  for (const how of ['here', 'in the terminal'] as const) {
    const a = asked();
    a.see(0, BOX);
    a.hook(10, bash(wide, 'Cleans the build'));
    for (const ms of [100, 5700]) a.see(ms, BOX);
    for (const ms of [6000, 6130]) a.see(ms, runs(wide, 'Cleans the build'));
    assert.deepEqual([a.q.card?.summary, a.no(6130)], [wide, null], how);
    a.hook(6200, bash(wide, 'Cleans the build'));
    if (how === 'here') a.q.answer(true, T + 6300);
    a.see(6400, BUSY);
    a.hook(6500, bash(narrow, 'Cleans the build'));
    if (how === 'in the terminal') a.event(6600, ran(bash(wide, 'Cleans the build')));
    for (const ms of [7000, 7130]) a.see(ms, runs(wide, 'Cleans the build'));
    assert.match(a.no(7130) ?? '', /more than one thing/, how);
  }
});

test('one that left before its dialog was known is in the way wherever that dialog does not speak against it: cut before its words tell, the dialog is its, and another call that begins alike is not answered on it', () => {
  const deploy = 'cd /w/shop\n\nnpm run deploy -- --prod\nnpm publish\ngit push --force', cut = runs('cd /w/shop\n\n… +3 lines', 'Deploys the shop');
  for (const other of [null, 'cd /w/shop', 'cd /w/shop && npm test'] as const) {
    const a = asked();
    a.see(0, BOX);
    a.hook(10, bash(deploy, 'Deploys the shop'));
    for (const ms of [100, 5500]) a.see(ms, BOX);
    if (other) a.hook(5600, bash(other, ''));
    for (const ms of [6000, 6130]) a.see(ms, cut);
    // (A command that the sign says goes on is not the one drawn there whole: beside that one too, the dialog is the deploy's, and the card says so.)
    if (other !== 'cd /w/shop && npm test') assert.deepEqual([a.q.card?.summary, a.no(6130)], [deploy, null], other ?? 'alone');
    else assert.match(a.no(6130) ?? '', /keeps in mind/, other);
  }
  // Two that left so, and nothing that waits: the card is read from the screen, and not answered.
  const two = asked();
  two.see(0, BOX);
  two.hook(10, bash(deploy, 'Deploys the shop'));
  two.hook(20, bash('cd /w/shop && npm test', ''));
  for (const ms of [100, 5500]) two.see(ms, BOX);
  for (const ms of [6000, 6130]) { two.see(ms, cut); assert.deepEqual([two.q.card?.summary, /keeps in mind/.test(two.no(ms) ?? '')], ['Do you want to proceed?', true], `${ms}`); }
  // Nor does a hook that comes while that dialog stands take it.
  const b = asked();
  b.see(0, BOX);
  b.hook(10, bash(deploy, 'Deploys the shop'));
  for (const ms of [100, 5500]) b.see(ms, BOX);
  for (const ms of [6000, 6130]) b.see(ms, cut);
  b.hook(6200, bash('cd /w/shop && npm test', ''));
  b.see(6300, cut);
  assert.match(b.no(6300) ?? '', /more than one thing|keeps in mind/);
});

test('one that left with its dialog seen is no late one: a dialog without its top after the prompt box is the waiting question\'s', () => {
  const a = asked();
  a.hook(0, bash('npm test', 'Runs the tests'));
  for (const ms of [100, 230]) a.see(ms, runs('npm test', 'Runs the tests'));
  for (const ms of [1000, 1800]) a.see(ms, BOX);
  a.hook(2000, bash('npm run build', 'Builds it'));
  for (const ms of [2100, 2230]) a.see(ms, tall(runs('npm run build', 'Builds it'), 6));
  assert.deepEqual([a.q.card?.summary, a.no(2230)], ['npm run build', null]);
});
