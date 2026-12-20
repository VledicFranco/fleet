// A question that stands alone on its dialog, all of it on the screen, can be answered (docs/spec.md «Several questions at once»): however its words
// are written or drawn, after the question before it was answered, and once a hook that was late has come. Pure: Questions on a clock the test moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyScreen } from '@fleet/claude';
import type { SessionInfo } from '@fleet/protocol';
import { DIALOG_GONE_MS, Questions } from './questions.ts';
import { hookOutcome } from './signals.ts';
import { bash, BOX, creates, plans, runs, tall, uses } from './typed.testkit.ts';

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

/** Claude Code's Fetch dialog as recorded (packages/claude/src/screens.testkit.ts, FETCH): under the address, the tool's own line. */
const fetched = (url: string) => `${'─'.repeat(80)}\n Fetch\n\n   ${url}\n   Claude wants to fetch content from example.com\n\n Do you want to allow Claude to fetch this content?\n ❯ 1. Yes\n   2. Yes, and don't ask again for example.com\n   3. No, and tell Claude what to do differently (esc)`;
const get = (url: string, description?: string) => ({ tool_name: 'WebFetch', tool_input: { url, prompt: 'What do they cost?', ...(description ? { description } : {}) } });

test('a fetch is answered on its own dialog, with the tool\'s own line under its address; of two addresses that begin alike, the one drawn there is not the other\'s', () => {
  // (Given a description, as no fetch is, that is not drawn under it either: only a shell command's is.)
  for (const about of [undefined, 'Gets the prices']) {
    const a = asked();
    a.hook(0, get('https://example.com/prices', about));
    a.see(100, fetched('https://example.com/prices'));
    assert.deepEqual([a.q.card?.summary, a.no(100)], ['https://example.com/prices', null], about);
  }
  const base = 'https://example.com/report?from=2026-01-01&to=2026-12-31';
  for (const order of [0, 1]) {
    const b = asked(), calls = [get(`${base}&page=2`), get(`${base}&delete=all`)];
    (order ? [...calls].reverse() : calls).forEach((c, i) => b.hook(i * 10, c));
    b.see(100, fetched(`${base}&delete=all`));
    assert.ok(b.no(100) !== null || b.q.card?.summary === `${base}&delete=all`, `${order}: ${b.q.card?.summary}`);
  }
});

test('under a shell command given no description stands Claude Code\'s own line: alone it is answered, and the dialog of a longer one is not a shorter one\'s', () => {
  for (const line of ['Run shell command', '']) {
    const a = asked();
    a.hook(0, bash('npm test', ''));
    a.see(100, runs('npm test', line));
    assert.deepEqual([a.q.card?.summary, a.no(100)], ['npm test', null], line);
  }
  const fix = (s: string) => `git commit -m "$(cat <<'EOF'\n${s}\nEOF\n)"`, push = `${fix('Fix the login')}\ngit push --force`;
  for (const order of [0, 1]) {
    const b = asked(), calls = [bash(fix('Fix the login page'), 'Commits the fix'), bash(push, '')];
    (order ? [...calls].reverse() : calls).forEach((c, i) => b.hook(i * 10, c));
    b.see(100, runs('git commit -m "Fix the login"\ngit push --force', 'Run shell command'));
    assert.ok(b.no(100) !== null || b.q.card?.summary === push, `${order}: ${b.q.card?.summary}`);
  }
});

test('a described command with a blank line in it is answered beside a shorter one that is its first part', () => {
  const long = 'cd /w/project\n\nnpm run deploy';
  for (const order of [0, 1]) {
    const a = asked(), calls = [bash('cd /w/project', 'Goes there'), bash(long, 'Deploys it')];
    (order ? [...calls].reverse() : calls).forEach((c, i) => a.hook(i * 10, c));
    for (const ms of [100, 6100]) a.see(ms, runs(long, 'Deploys it'));
    assert.deepEqual([a.q.card?.summary, a.no(6100)], [long, null], `${order}`);
  }
});

test('two calls of one command, one given a description and one not: the line under it tells whose dialog it is, and each is answered on its own', () => {
  for (const [line, mine] of [['Run shell command', 0], ['', 0], ['Runs the tests', 10]] as const) {
    const a = asked();
    a.hook(0, bash('npm test', ''));
    a.hook(10, bash('npm test', 'Runs the tests'));
    for (const ms of [100, 230]) a.see(ms, runs('npm test', line));
    assert.deepEqual([a.q.card?.at, a.no(230)], [new Date(T + mine).toISOString(), null], line);
  }
});

test('a dialog whose explanation opens in another width is the same dialog: the only question is answered on it', () => {
  const call = 'crm - Hold on (MCP)(text: "Please wait for the shop to open its doors")', about = 'Waits until the shop is open and then goes on';
  const dlg = (w: number, explained: boolean) => {
    const wrap = (s: string, ind: number) => { const out: string[] = []; for (let i = 0; i < s.length; i += w - ind) out.push(' '.repeat(ind) + s.slice(i, i + w - ind)); return out; };
    return ['─'.repeat(w), ' Tool use', '', ...wrap(call, 3), ...wrap(about, 3), '', ...(explained ? [...wrap('It holds the call until the crm says the shop has opened', 1), ''] : []), ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' esc to cancel'].join('\n');
  };
  const a = asked();
  a.hook(0, mcp('mcp__crm__wait', { text: 'Please wait for the shop to open its doors' }));
  a.see(100, dlg(80, false));
  assert.equal(a.no(100), null);
  a.q.resized(T + 200);
  for (const ms of [4200, 4400, 60_000]) a.see(ms, dlg(45, true));
  assert.equal(a.no(60_000), null);
});

test('a dialog read from the screen before its hook came is taken over by the hook, also where the command has what prints as nothing in it', () => {
  const shell = (c: string) => ['─'.repeat(60), ' Shell', '', '   In /w/project:', `   $ ${c}`, '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' esc to cancel'].join('\n');
  for (const command of ['git commit -m "Fix\u200b the login"', 'npm test']) {
    const a = asked();
    a.see(100, shell(command));
    a.hook(300, bash(command, ''));
    a.see(400, shell(command));
    assert.deepEqual([a.q.card?.tool, a.no(400)], ['Bash', null], command);
  }
});

test('a dialog that left for the prompt box without its call ending was a no in the terminal: what was not drawn of its turn is forgotten, and a file of the same name is answered later', () => {
  // The prompt box standing, or a new prompt taken at once.
  for (const stood of [true, false]) {
    const a = asked(), write = (file_path: string) => ({ tool_name: 'Write', tool_input: { file_path, content: 'x' } });
    a.hook(0, bash('npm test'));
    a.hook(10, write('/w/b/a.md'));
    for (const ms of [100, 230]) a.see(ms, runs('npm test'));
    a.see(1000, BOX);
    if (stood) a.see(1000 + DIALOG_GONE_MS, BOX);
    a.event(stood ? 2000 : 1100, { hook_event_name: 'UserPromptSubmit', prompt: 'go on' });
    a.see(8000, BOX);
    a.hook(8100, write('/w/a.md'));
    for (const ms of [8200, 8330]) a.see(ms, creates('a.md', 'x'));
    assert.deepEqual([a.q.card?.summary, a.no(8330)], ['/w/a.md', null], `${stood}`);
  }
});

test('two calls of one command whose descriptions differ do the same: where the dialog does not tell which one it is, it is answered', () => {
  const a = asked();
  a.hook(0, bash('npm test', 'Runs the tests'));
  a.hook(10, bash('npm test', 'Checks it again'));
  for (const ms of [100, 230]) a.see(ms, tall(runs('npm test', 'Runs the tests'), 6));
  assert.deepEqual([a.q.card?.summary, a.no(230)], ['npm test', null]);
});

test('after a hook was cut off on its way, the dialog that stood there before it is still answered: Claude Code draws a dialog only after its hook', () => {
  const a = asked();
  a.hook(0, bash('npm test'));
  a.see(100, runs('npm test'));
  a.q.lost(T + 1000);
  a.see(1100, runs('npm test'));
  assert.equal(a.no(1100), null);
});
