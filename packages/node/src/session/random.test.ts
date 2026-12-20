// What nobody thought of: agents that ask side by side, in a terminal that changes its height under an open dialog, answered now on a card and now in the
// terminal. Every hook has come before its dialog. The one thing that must never happen is that an answer is typed into another question's dialog.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyScreen } from '@fleet/claude';
import type { SessionInfo } from '@fleet/protocol';
import { Questions } from './questions.ts';
import { hookOutcome } from './signals.ts';
import { bash, BOX, creates, plans, runs, tall, uses, whole } from './typed.testkit.ts';

/** The same numbers for the same seed, so that a failure can be run again. */
const numbers = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

interface Asks { call: { tool_name: string; tool_input: object }; screen: string }
const commit = (s: string) => `git commit -m "$(cat <<'EOF'\n${s}\nEOF\n)"`, drawn = (c: string) => c.replace(/"\$\(cat <<'EOF'\n([\s\S]*?)\nEOF\n\)"/g, '"$1"');
const many = Array.from({ length: 30 }, (_, i) => `echo line ${i}`), cut = (c: string) => { const l = c.split('\n'); return l.length > 8 ? `${l.slice(0, 8).join('\n')}\n…` : c; };
const COMMANDS = ['npm test', 'npm test\nrm -rf build', 'npm test && rm -rf build', 'rm -rf build', 'cd /w/project && node build.mjs', 'cd /w/project && rm -rf data', 'git add -A', `git add -A\n${commit('Fix the login')}`,
  `git add -A\n${commit('Fix the login')}\ngit push --force`, commit('Fix the login'), commit('Fix the login page'), many.join('\n'), ['echo first', ...many].join('\n')];
const FILES = ['/w/index.ts', '/w/a/index.ts', '/w/b/index.ts', '/w/a.md'];
const CALLS: Array<[string, string, object]> = [
  ['mcp__bank__pay', 'bank - Pay', { to: 'Ana', amount: 900 }], ['mcp__bank__pay', 'bank - Pay', { to: 'Bob' }], ['mcp__bank__balance', 'bank - Balance', { of: 'Ana' }], ['mcp__bank__list', 'bank - List', {}], ['mcp__git__status', 'git - Status', {}],
  ['mcp__fs__list', 'fs - List', { path: '.' }], ['mcp__web__shot', 'web - Shot', { full: true }], ['mcp__web__shot', 'web - Shot', {}],
];
const ASKS: Asks[] = [
  ...COMMANDS.flatMap((c) => ['Runs it', 'npm test'].map((description) => ({ call: bash(c), screen: runs(cut(drawn(c)), description) }))),
  ...FILES.flatMap((f) => [{ call: { tool_name: 'Write', tool_input: { file_path: f } }, screen: creates(f.slice(3), 'npm test').replace(/create \S+\?/, `create ${f.split('/').at(-1)}?`) },
    { call: { tool_name: 'Edit', tool_input: { file_path: f } }, screen: whole('Edit file', f.slice(3), 'rm -rf build', `Do you want to make this edit to ${f.split('/').at(-1)}?`, ['Yes', 'No']) }]),
  ...CALLS.map(([tool_name, says, tool_input]) => ({ call: { tool_name, tool_input }, screen: uses(`${says} (MCP)(${Object.entries(tool_input).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ')})\nOf this server`) })),
  ...['Fill the table', 'npm test', 'Empty the table\nand then\nfill it'].map((plan) => ({ call: { tool_name: 'ExitPlanMode', tool_input: { plan } }, screen: plans(plan) })),
];
/** With Claude Code's explanation of the command opened above its question. */
const explained = (screen: string) => screen.replace('\r\n\r\n Do you want', '\r\n\r\n It is run\r\n in this folder\r\n and leaves the rest\r\n as it was\r\n\r\n Do you want');

function round(seed: number): { typed: number; lone: number; wrong: string[]; stuck: string[] } {
  const rnd = numbers(seed), pick = <T>(of: readonly T[]): T => of[Math.floor(rnd() * of.length)];
  const q = new Questions(), info = { state: 'busy', limitHit: null } as SessionInfo, log: string[] = [], out = { typed: 0, lone: 0, wrong: [] as string[], stuck: [] as string[] };
  let now = Date.parse('2026-12-20T10:00:00.000Z'), rows = 40, asked = 0, explains = false;
  const open: Asks[] = [];
  const hook = (name: string, call: object) => { now += 50; q.hook(hookOutcome(info, { hook_event_name: name, ...call })!, now); };
  const draw = (screen: string) => { for (const ms of [130, 130]) { now += ms; q.see(classifyScreen(tall(screen, rows).replaceAll('\r\n', '\n')), now); } };
  const ask = () => { const a = pick(ASKS); asked++; open.push(a); hook('PermissionRequest', a.call); log.push(`asks ${a.call.tool_name} ${JSON.stringify(a.call.tool_input)}`); };
  const size = (n: number) => { if (n !== rows) { rows = n; now += 20; q.resized(now); log.push(`${n} rows`); } };
  const next = () => {
    const [a] = open.splice(0, 1);
    if (rnd() < 0.3) hook('PostToolUse', a.call);
    if (rnd() < 0.5) { draw(BOX); if (rnd() < 0.5) { now += 900; q.see(q.screen!, now); } }
  };
  size(pick([40, 40, 9]));
  ask();
  for (let step = 0; step < 16 && (open.length || asked < 5); step++) {
    if (!open.length || (asked < 5 && rnd() < 0.35)) { ask(); continue; }
    const [a] = open;
    if (rnd() < 0.3) size(pick([40, 40, 12, 10, 9, 8, 7, 6]));
    const more = rnd() < 0.15;
    explains ||= more;
    draw(more ? explained(a.screen) : a.screen);
    log.push(`draws ${a.call.tool_name} ${JSON.stringify(a.call.tool_input)}${more ? ', explained' : ''}`);
    if (rnd() < 0.2) continue;
    if (rnd() < 0.35) { log.push('answered in the terminal'); next(); continue; }
    const card = q.card, its = hookOutcome(info, { hook_event_name: 'PermissionRequest', ...a.call })!.asked!, no = q.refusesAnswer(card ?? undefined, now);
    // (An explanation that opens where the title is off the screen, or under a command that is cut, looks like the next dialog: who opened it is at the terminal.)
    if (asked === 1 && !(explains && (rows < 40 || a.screen.includes('…')))) { out.lone++; if (no) out.stuck.push([...log, no].join('\n')); }
    if (no) { log.push('refused'); if (rnd() < 0.5) next(); continue; }
    out.typed++;
    if (card!.tool !== its.tool || card!.summary !== its.summary) out.wrong.push([...log, `the answer to ${card!.tool} ${card!.summary} went there`].join('\n'));
    q.answer(rnd() < 0.8, now);
    log.push('answered on the card');
    next();
  }
  return out;
}

test('whatever the order, the height of the terminal and who answers: no answer goes into the dialog of another question, and one alone can be answered', () => {
  let typed = 0, lone = 0;
  for (let seed = 1; seed <= 3000; seed++) {
    const r = round(seed);
    typed += r.typed;
    lone += r.lone;
    assert.deepEqual(r.wrong, [], `seed ${seed}:\n${r.wrong[0]}`);
    assert.deepEqual(r.stuck, [], `seed ${seed}, refused:\n${r.stuck[0]}`);
  }
  assert.ok(typed > 4000 && lone > 1000, `it answers enough to say something: ${typed}, ${lone}`);
});
