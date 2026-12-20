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
    [[described('npm test', 'npm publish'), bash('npm test\nnpm publish\nnpm run deploy\ngit tag v2\ngit push --tags')], runs('npm test\nnpm publish\n… +3 lines', 'Releases it')],
    [[described('npm test', 'npm publish'), bash('npm test\nnpm publish')], runs('npm test', 'npm publish')],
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

test('what the sandbox asks, answered on the card and its key lost, is read anew from its dialog drawn in another size', () => {
  for (const ms of [400, 5500]) {
    const a = asked();
    a.see(100, tall(CONNECTS, 6));
    a.q.answer(true, T + 200);
    a.q.resized(T + ms - 100);
    a.see(ms, CONNECTS);
    assert.deepEqual([a.q.card?.summary, a.no(ms)], ['Do you want to allow this connection?', null], `${ms}`);
  }
});
