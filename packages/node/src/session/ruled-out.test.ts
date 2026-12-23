import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyScreen } from '@fleet/claude';
import type { SessionInfo } from '@fleet/protocol';
import { Questions } from './questions.ts';
import { hookOutcome } from './signals.ts';
import { bash, BOX, CONNECTS, runs, tall, uses } from './typed.testkit.ts';

const T = Date.parse('2026-12-20T10:00:00.000Z');

/** Questions on a clock that the test moves: every call says how many ms after T it comes. */
function asked() {
  const q = new Questions();
  const hook = (ms: number, more: object) => q.hook(hookOutcome({ state: 'busy', limitHit: null } as SessionInfo, { hook_event_name: 'PermissionRequest', ...more })!, T + ms);
  const see = (ms: number, screen: string) => q.see(classifyScreen(screen.replaceAll('\r', '')), T + ms);
  return { q, hook, see, no: (ms: number) => q.refusesAnswer(q.card ?? undefined, T + ms) };
}
const described = (command: string, description: string) => ({ tool_name: 'Bash', tool_input: { command, description } });
const mcp = (tool_name: string, tool_input: object) => ({ tool_name, tool_input });
const long = Array.from({ length: 30 }, (_, i) => `echo line ${i}`).join('\n'), cut = runs(`${long.split('\n').slice(0, 3).join('\n')}\n… +27 lines`);

test('where two that differ can both be the dialog, however much better one fits, neither is answered; where the others are ruled out, the one left is', () => {
  for (const [calls, screen] of [
    // Given nothing, under a title that names neither; the description names the other one.
    [[mcp('mcp__web__screenshot', {}), mcp('mcp__web__list', {})], uses('web - Take a picture (MCP)()\nTakes a picture of the page; see `list`')],
    // A title that ends in the other tool's name, both given the same.
    [[mcp('mcp__crm__delete', { id: 7 }), mcp('mcp__crm__customer', { id: 7 })], uses('crm - Remove customer (MCP)(id: 7)\nRemoves a customer for good')],
    // The line cut as a whole: the names after the cut are not drawn.
    [[mcp('mcp__bank__pay', { to: 'Ana', note: 'For the rent of the whole year', amount: 900 }), mcp('mcp__bank__pay', { to: 'Ana', note: 'For the rent of the whole house' })], uses('bank - Pay (MCP)(to: "Ana", note: "For the rent of the whole…)\nPays')],
    // A short command whose description is the long one's next line; the long one cut.
    [[described('npm test', 'npm publish'), bash('npm test\nnpm publish\nnpm run deploy\ngit tag v2\ngit push --tags', 'Releases it')], runs('npm test\nnpm publish\n… +3 lines', 'Releases it')],
    // Given no description, the long one can have nothing under it; given one, it would have that there.
    [[described('npm test', 'npm publish'), bash('npm test\nnpm publish', '')], runs('npm test', 'npm publish')],
  ] as const) {
    for (const order of [calls, [...calls].reverse()]) {
      const a = asked();
      order.forEach((c, i) => a.hook(i * 10, c));
      a.see(100, screen);
      assert.notEqual(a.no(100), null, `${screen.slice(0, 60)}: ${a.q.card?.summary}`);
    }
  }
  // The short command's own dialog rules the long one out.
  const a = asked();
  a.hook(0, bash('npm test\nnpm publish\nnpm run deploy'));
  a.hook(10, described('npm test', 'Runs the tests'));
  a.see(100, runs('npm test', 'Runs the tests'));
  assert.deepEqual([a.q.card?.summary, a.no(100)], ['npm test', null]);
});

test('the only question whose hook came is not answered in a dialog that speaks against it, drawn before the hook of its own', () => {
  for (const [call, screen] of [
    [mcp('mcp__crm__sort', { by: 'customer_id' }), uses('crm - Delete (MCP)(customer_id: 7)\nDeletes it')],
    [described('npm test', 'Runs the tests'), runs('npm test\nrm -rf build', 'Cleans up')],
  ] as const) {
    const a = asked();
    a.hook(0, call);
    a.see(100, screen);
    a.see(6000, screen);
    assert.notEqual(a.no(6000), null, screen.slice(0, 60));
  }
});

test('one that waits beside one that was answered, which can have stood there before the prompt box, is answered once its own cut dialog stands there', () => {
  const a = asked();
  a.hook(0, bash('npm run e2e'));
  a.hook(10, bash(long));
  a.see(100, runs('npm run e2e'));
  a.q.answer(true, T + 200);
  a.q.resized(T + 250);
  a.see(300, tall(runs('npm run e2e'), 8));
  a.see(1300, BOX);
  a.see(2100, BOX);
  a.see(2200, cut);
  assert.deepEqual([a.q.card?.summary, a.no(2200)], [long, null]);
  // A dialog that says nothing of it, not even its start, is still no guess's.
  const b = asked();
  b.hook(0, bash('npm run e2e'));
  b.hook(10, bash(long));
  b.see(100, runs('npm run e2e'));
  b.q.answer(true, T + 200);
  b.q.resized(T + 250);
  b.see(300, tall(runs('npm run e2e'), 8));
  b.see(1300, BOX);
  b.see(2100, BOX);
  b.see(2200, tall(runs('rm -rf build'), 8));
  assert.notEqual(b.no(2200), null);
});

test('what the sandbox asks, answered on the card and its key lost, is read anew from its dialog drawn in another size, once its answer\'s 5 s are over', () => {
  // (Before that its key may only be slow: a second one would land in whatever is drawn next.)
  for (const [first, then] of [[tall(CONNECTS, 6), CONNECTS], [CONNECTS, tall(CONNECTS, 6)]]) for (const ms of [400, 5500]) {
    const a = asked();
    a.see(100, first);
    a.q.answer(true, T + 200);
    a.q.resized(T + ms - 100);
    a.see(ms, then);
    if (ms > 5200) a.see(ms + 200, CONNECTS);
    // (A yes that may still arrive was given to what was read of it then: the card says no more until it is asked anew.)
    const read = first === CONNECTS || ms > 5200 ? /^example\.com$/ : /^a website whose name Fleet cannot read whole on its screen \(it offers «Yes, and don't ask again for example\.com»\)$/;
    assert.match(a.q.card?.summary ?? '', read, `${ms}`);
    assert.equal(a.no(ms + 200), ms > 5200 ? null : 'It asks for nothing now', `${ms}`);
  }
});

test('a longer command is answered on its own dialog however it is written: what prints as nothing, carriage returns, a description with a line break or a tab, a short start', () => {
  for (const [short, long, description, drawn] of [
    ['git add -A', 'git add -A\ngit commit -m "Fix\u200b the login"\ngit push --force', 'Commits and pushes', 'git add -A\ngit commit -m "Fix\u200b the login"\ngit push --force'],
    ['git add -A', 'git add -A\r\ngit push --force', 'Pushes', 'git add -A\ngit push --force'],
    ['npm test', 'npm test\nnpm publish', 'Tests\nand publishes', 'npm test\nnpm publish'],
    ['npm test', 'npm test\nnpm publish', 'Tests\tand publishes', 'npm test\nnpm publish'],
    ['cd web', 'cd web\nls\ngit push --force origin main', 'Pushes the site', 'cd web\nls\n… +1 line'],
  ] as const) for (const first of [short, long]) {
    const a = asked(), calls = [bash(short, ''), bash(long, description)];
    for (const [i, call] of (first === short ? calls : calls.reverse()).entries()) a.hook(i * 10, call);
    a.see(100, runs(drawn, description.replace('\t', ' ')));
    const its = hookOutcome({ state: 'busy', limitHit: null } as SessionInfo, { hook_event_name: 'PermissionRequest', ...bash(long, description) })!.asked!.summary;
    assert.deepEqual([a.q.card?.summary, a.no(100)], [its, null], `${JSON.stringify(long)} ${first === short}`);
  }
});

test('a command given no description is not answered on a longer one\'s dialog, whose hook may come after it: the line right under it says so', () => {
  for (const [command, screen] of [
    ['npm test', runs('npm test\nrm -rf build', 'Clears the build')],
    ['git add -A', runs('git add -A\ngit commit -m "Fix it"\n… +1 line', 'Commits and pushes')],
    ['git add -A', runs('git add -A\ngit push --force', '')],
  ] as const) for (const late of [false, true]) {
    const a = asked();
    if (late) a.see(50, screen);
    a.hook(60, bash(command, ''));
    for (const ms of [100, 6100]) { a.see(ms, screen); assert.notEqual(a.no(ms), null, `${command} ${late} ${ms}`); }
  }
});

test('two calls are one only where they were given the same: a card that reads alike is not enough', () => {
  const a = asked(), write = (content: string) => mcp('mcp__fs__write_file', { path: 'notes.md', content });
  a.hook(0, write('Meeting at ten. Bring the contract'));
  a.hook(10, write('Meeting at ten. Bring nothing; the deal is off'));
  a.see(100, uses('fs - Write file (MCP)(path: "notes.md", content: "Meeting at ten. Bring…")'));
  assert.notEqual(a.no(100), null);
});

test('a question that left with its dialog seen still stands in the way of a look at that dialog without its top, until the prompt box came', () => {
  for (const box of [false, true]) {
    const a = asked(), rm = bash('rm -rf build', 'Cleans up');
    a.hook(0, rm);
    a.see(100, runs('rm -rf build', 'Cleans up'));
    a.hook(150, { tool_name: 'mcp__bank__pay', tool_input: { to: 'Ana' } });
    a.q.hook(hookOutcome({ state: 'busy', limitHit: null } as SessionInfo, { hook_event_name: 'Stop' })!, T + 160);
    a.see(200, box ? BOX : '✻ Thinking…');
    a.see(1100, box ? BOX : '✻ Thinking…');
    a.see(1200, tall(runs('rm -rf build', 'Cleans up'), 6));
    if (box) assert.equal(a.q.card?.tool, 'mcp__bank__pay');
    else assert.notEqual(a.no(1200), null, 'no yes for the payment goes into the dialog of rm');
  }
});

test('after a hook was lost no dialog is answered here for ten minutes, the prompt box or not: the one that stands there can be its, and so can one drawn after the turn', () => {
  const a = asked();
  a.hook(0, bash('npm test'));
  a.see(100, runs('npm test'));
  assert.equal(a.no(100), null);
  a.q.lost(T + 150);
  for (const ms of [200, 6000]) { a.see(ms, runs('npm test')); assert.match(a.no(ms) ?? '', /^A hook did not reach Fleet/, `${ms}`); }
  a.see(6100, BOX);
  a.hook(6200, bash('npm run build'));
  a.see(6300, runs('npm run build'));
  assert.match(a.no(6300) ?? '', /^A hook did not reach Fleet/, 'after the prompt box');
  a.see(7000, BOX);
  a.hook(600_200, bash('npm run lint'));
  a.see(600_300, runs('npm run lint'));
  assert.equal(a.no(600_300), null);
});
