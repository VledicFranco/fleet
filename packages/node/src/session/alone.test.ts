// A question that stands alone on its dialog, all of it on the screen, can be answered (docs/spec.md «Several questions at once»): however its words
// are written or drawn, after the question before it was answered, and once a hook that was late has come. Pure: Questions on a clock the test moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyScreen } from '@fleet/claude';
import type { SessionInfo } from '@fleet/protocol';
import { Questions } from './questions.ts';
import { hookOutcome } from './signals.ts';
import { bash, BOX, plans, runs, tall, uses } from './typed.testkit.ts';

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

test('a command alone on its dialog is answered however it is written: with what prints as nothing, carriage returns, a description with a line break or a tab, cut after a short start', () => {
  for (const [command, description, drawn] of [
    ['git add -A\ngit commit -m "Fix\u200b the login"', 'Commits', 'git add -A\ngit commit -m "Fix\u200b the login"'],
    ['git add -A\r\ngit push', 'Pushes', 'git add -A\ngit push'],
    ['npm test', 'Run the\ntests', 'npm test'],
    ['npm test', 'Run\tthe tests', 'npm test'],
    ['cd web\nls\ngit push --force origin main', 'Pushes the site', 'cd web\nls\n… +1 line'],
  ] as const) {
    const a = asked();
    a.hook(0, bash(command, description));
    for (const ms of [100, 6000, 66_000]) { a.see(ms, runs(drawn, description.replace('\t', ' '))); assert.equal(a.no(ms), null, `${JSON.stringify(command)} ${ms}`); }
  }
});

test('after a command is answered, the next one that begins with it is answered: what stands under the first one now is no description of it', () => {
  for (const how of ['terminal yes', 'terminal no', 'card yes', 'card no'] as const) {
    const a = asked();
    a.hook(0, bash('cd /w/project', ''));
    a.hook(10, bash('cd /w/project\nnpm run deploy', 'Deploys it'));
    a.see(100, runs('cd /w/project', ''));
    assert.equal(a.no(100), null, how);
    if (how.startsWith('card')) a.q.answer(how === 'card yes', T + 200);
    for (const ms of [300, 6300, 600_300]) {
      a.see(ms, runs('cd /w/project\nnpm run deploy', 'Deploys it'));
      assert.deepEqual([a.q.card?.summary, a.no(ms)], ['cd /w/project\nnpm run deploy', null], `${how} ${ms}`);
    }
  }
});

test('after an MCP call that was given nothing is answered, the next one of its server is answered: a dialog keeps its title', () => {
  // (Two such that wait at once are answered in the terminal: a title can be another tool's whole name.)
  for (const how of ['terminal yes', 'terminal no', 'card yes', 'card no'] as const) {
    const a = asked();
    a.hook(0, mcp('mcp__web__shot', {}));
    a.see(100, uses('web - Shot (MCP)()'));
    assert.equal(a.no(100), null, how);
    if (how.startsWith('card')) a.q.answer(how === 'card yes', T + 200);
    a.hook(250, mcp('mcp__web__list', {}));
    for (const ms of [300, 6300, 600_300]) {
      a.see(ms, uses('web - List (MCP)()'));
      assert.deepEqual([a.q.card?.tool, a.no(ms)], ['mcp__web__list', null], `${how} ${ms}`);
    }
  }
});

test('one first seen without its top is answered once its dialog stands whole, its explanation opened', () => {
  for (const input of [{ text: 'Please wait… a while' }, { to: 'Ana' }]) {
    const a = asked(), drawn = uses(`crm - Hold on (MCP)(${Object.entries(input).map(([k, v]) => `${k}: "${v}"`).join(', ')})\nWaits`);
    a.hook(0, mcp('mcp__crm__wait', input));
    a.see(100, tall(drawn, 9));
    a.q.resized(T + 200);
    const explained = drawn.replace('\r\n\r\n Do you want', '\r\n\r\n It waits until\r\n the shop is open\r\n\r\n Do you want');
    for (const ms of [300, 60_300]) { a.see(ms, explained); assert.equal(a.no(ms), null, `${JSON.stringify(input)} ${ms}`); }
  }
});

test('a plan whose hook came long before its dialog brings its question back: by its letters, as markdown draws it', () => {
  for (const [plan, drawn] of [['# Plan\n1. **Fill** the table', 'Plan\n1. Fill the table'], ['1. Fill the table', '1. Fill the table']]) {
    const a = asked();
    a.see(0, BOX);
    a.hook(50, { tool_name: 'ExitPlanMode', tool_input: { plan } });
    a.see(100, BOX);
    a.see(6100, BOX);
    a.see(6200, plans(drawn));
    assert.deepEqual([a.q.card?.summary, a.no(6200)], [JSON.stringify({ plan }), null], plan);
  }
});

test('a dialog read from the screen, whose hook had left before it came, is that hook\'s question where its words stand there', () => {
  const a = asked();
  a.see(0, BOX);
  a.hook(50, bash('npm run e2e'));
  a.hook(60, bash('cd /w/p'));
  a.see(100, BOX);
  a.see(6100, BOX);
  a.see(6200, tall(runs('cd /w/p'), 6));
  a.q.resized(T + 6300);
  a.see(6400, runs('cd /w/p'));
  assert.deepEqual([a.q.card?.summary, a.no(6400)], ['cd /w/p', null]);
});

test('one taken for a dialog that a hook which came later fits too was not surely seen: its own dialog waits for the other call to end', () => {
  const many = Array.from({ length: 30 }, (_, i) => `echo line ${i}`).join('\n'), cut = (n: number) => runs(`${many.split('\n').slice(0, 3).join('\n')}\n… +${n} lines`);
  const a = asked();
  a.hook(0, bash(`${many}\nnpm publish`));
  a.see(100, cut(27));
  a.hook(200, bash(many));
  a.see(300, cut(27));
  assert.notEqual(a.no(300), null);
  a.see(400, BOX); // answered in the terminal
  a.see(1900, BOX);
  a.see(2000, cut(28));
  assert.notEqual(a.no(2000), null, 'the yes for the 30 echoes is not typed into the one that ends in npm publish');
  a.event(2100, ran(bash(many)));
  a.see(2200, cut(28));
  assert.deepEqual([a.q.card?.summary, a.no(2200)], [`${many}\nnpm publish`, null]);
});

test('a command with what prints as nothing is its own where the terminal keeps that or drops it, in a dialog Fleet knows or one it cannot read', () => {
  const shell = (c: string, where = '') => [
    '─'.repeat(60), ' Shell', '', ...(where ? [`   ${where}`] : []), `   $ ${c}`, '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' esc to cancel',
  ].join('\r\n');
  for (const command of ['git commit -m "Fix\u200b the login"', 'git commit -m "Fix\r the login"']) for (const drawn of [command, command.replace(/[\u200b\r]/, '')]) {
    for (const screen of [runs(drawn, ''), shell(drawn), shell(drawn, 'In /w/project:')]) {
      const a = asked();
      a.hook(0, bash(command, ''));
      a.see(100, screen);
      assert.equal(a.no(100), null, `${JSON.stringify(drawn)} ${screen.includes('Shell') ? 'Shell' : 'Bash'}`);
    }
  }
});

test('a call that ran ends its own question, not that of another call with the same command, whose dialog is still to come', () => {
  const a = asked(), first = bash('npm test', 'Runs them again'), second = bash('npm test', 'Runs the tests');
  a.hook(0, first);
  a.hook(50, second);
  a.see(100, runs('npm test', 'Runs the tests'));
  a.see(230, runs('npm test', 'Runs the tests'));
  assert.deepEqual([a.q.card?.summary, a.no(230)], ['npm test', null]);
  // Answered in the terminal, it ran; the other one's dialog comes and is that one's.
  a.event(300, ran(second));
  a.see(400, runs('npm test', 'Runs them again'));
  a.see(530, runs('npm test', 'Runs them again'));
  assert.deepEqual([a.q.card?.summary, a.no(530)], ['npm test', null]);
});
