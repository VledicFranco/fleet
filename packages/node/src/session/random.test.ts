// What nobody thought of: agents that ask side by side, in a terminal that changes its size under an open dialog, answered now on a card and now in the
// terminal, with keys that get lost and the sandbox asking in between. Every hook has come before its dialog. The one thing that must never happen is that
// an answer is typed into another question's dialog.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyScreen } from '@fleet/claude';
import { NETWORK, type SessionInfo } from '@fleet/protocol';
import { Questions } from './questions.ts';
import { hookOutcome } from './signals.ts';
import { BOX, connects, creates, plans, rule, runs, tall, uses, whole } from './typed.testkit.ts';

/** The same numbers for the same seed, so that a failure can be run again. */
const numbers = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

/** `call`: null, the sandbox asks by itself, about `host`. `screen`: as it is drawn, its longer parts cut after so much of them. */
interface Asks { call: { tool_name: string; tool_input: object } | null; host?: string; screen: (cut: number) => string }
const commit = (s: string) => `git commit -m "$(cat <<'EOF'\n${s}\nEOF\n)"`, drawn = (c: string) => c.replace(/"\$\(cat <<'EOF'\n([\s\S]*?)\nEOF\n\)"/g, '"$1"');
const many = Array.from({ length: 30 }, (_, i) => `echo line ${i}`);
const lines = (c: string, n: number) => { const l = c.split('\n'); return l.length > n ? `${l.slice(0, n).join('\n')}\n${n % 2 ? '…' : `… +${l.length - n} lines`}` : c; };
const value = (v: unknown, n: number) => (typeof v === 'string' && v.length > 8 * n ? `${JSON.stringify(v).slice(0, 8 * n).trimEnd()}…` : JSON.stringify(v));
const COMMANDS = ['npm test', 'npm test\n', `${commit('Fix the login')}\n`, 'npm test\nrm -rf build', 'npm test && rm -rf build', 'rm -rf build', 'cd /w/project && node build.mjs', 'cd /w/project && rm -rf data', 'git add -A', `git add -A\n${commit('Fix the login')}`,
  `git add -A\n${commit('Fix the login')}\ngit push --force`, commit('Fix the login'), `${commit('Fix the login')}\ngit push --force`, commit('Fix the login page'), many.join('\n'), `${many.join('\n')}\nnpm publish`, ['echo first', ...many].join('\n'), 'npm run build:all', 'npm run build:all\nnpm run deploy:all\nnpm publish', 'npm test\nnpm publish\nnpm run deploy:all'];
const DESCRIPTIONS = ['Runs it', '\nRuns it', 'Step 2\n\nRuns it', 'npm test', 'npm publish', 'rm -rf build', 'git push of the fix', 'npm publish of it'];
const FILES = ['/w/index.ts', '/w/a/index.ts', '/w/b/index.ts', '/w/a.md'];
const CALLS: Array<[string, string, object]> = [
  ['mcp__bank__pay', 'bank - Pay', { to: 'Ana', amount: 900 }], ['mcp__bank__pay', 'bank - Pay', { to: 'Bob' }], ['mcp__bank__balance', 'bank - Balance', { of: 'Ana' }], ['mcp__bank__list', 'bank - List', {}], ['mcp__git__status', 'git - Status', {}],
  ['mcp__fs__list', 'fs - List', { path: '.' }], ['mcp__web__shot', 'web - Shot', { full: true }], ['mcp__web__shot', 'web - Shot', {}],
  ['mcp__web__open', 'web - Open', { url: 'https://shop.example/checkout/pay?order=12345&method=card', tab: true }], ['mcp__web__open', 'web - Open', { url: 'https://shop.example/checkout', tab: true }], ['mcp__web__open', 'web - Open', { tab: true }],
  ['mcp__bank__pay', 'bank - Pay', { to: 'Ana', note: 'For the rent of the whole year and the deposit' }], ['mcp__bank__pay', 'bank - Pay', { to: 'Ana' }], ['mcp__bank__pay', 'bank - Pay', { to: 'Ana', note: 'For the rent' }],
  ['mcp__bank__pay', 'bank - Pay', { to: 'Ana', note: 'Rent… and the rest' }], ['mcp__bank__pay', 'bank - Pay', { to: 'note' }], ['mcp__crm__delete', 'crm - Delete', { customer_id: 7 }], ['mcp__crm__delete', 'crm - Delete', { confirm: true }],
  ['mcp__crm__sort', 'crm - Sort', { by: 'customer_id' }], ['mcp__crm__sort', 'crm - Sort', { by: 'confirm' }], ['mcp__crm__wait', 'crm - Hold on', { text: 'Please wait…' }], ['mcp__crm__wait', 'crm - Hold on', { text: 'Please wait… a while' }], ['mcp__crm__wait', 'crm - Hold on', {}], ['mcp__crm__wait', 'crm - Wait', { text: 'Please wait…' }],
];
const HOSTS = ['one.example.com', 'two.example.com', 'example.com', 'files.of-a-longer-name.example.com'];
const ASKS: Asks[] = [
  ...COMMANDS.flatMap((c) => DESCRIPTIONS.map((description) => ({ call: { tool_name: 'Bash', tool_input: { command: c, description } }, screen: (n: number) => runs(lines(drawn(c), n), description) }))),
  ...COMMANDS.map((c) => ({ call: { tool_name: 'Bash', tool_input: { command: c } }, screen: (n: number) => runs(lines(drawn(c), n), 'Run shell command') })),
  ...FILES.flatMap((f) => [{ call: { tool_name: 'Write', tool_input: { file_path: f } }, screen: () => creates(f.slice(3), 'npm test').replace(/create \S+\?/, `create ${f.split('/').at(-1)}?`) },
    { call: { tool_name: 'Edit', tool_input: { file_path: f } }, screen: () => whole('Edit file', f.slice(3), 'rm -rf build', `Do you want to make this edit to ${f.split('/').at(-1)}?`, ['Yes', 'No']) }]),
  ...[...CALLS, ...CALLS, ...CALLS].map(([tool_name, says, tool_input]) => ({ call: { tool_name, tool_input }, screen: (n: number) => uses(`${says} (MCP)(${Object.entries(tool_input).map(([k, v]) => `${k}: ${value(v, n)}`).join(', ')})\nDeletes or sorts them by customer_id, please wait`) })),
  ...['Fill the table', 'npm test', 'Empty the table\nand then\nfill it'].map((plan) => ({ call: { tool_name: 'ExitPlanMode', tool_input: { plan } }, screen: () => plans(plan) })),
  ...HOSTS.map((host) => ({ call: null, host, screen: () => connects(host) })),
];
/** With Claude Code's explanation of the command opened above its question. */
const explained = (screen: string) => screen.replace('\r\n\r\n Do you want', '\r\n\r\n It is run\r\n in this folder\r\n and leaves the rest\r\n as it was\r\n\r\n Do you want');

/** On a narrow screen: every line that is longer goes on under its own start. */
const narrow = (screen: string, cols: number) => screen.split('\r\n').flatMap((l) => {
  if (/^[─╌]/.test(l)) return [l.slice(0, cols)];
  const edge = /^[\s❯]*/.exec(l)![0].length, out = [l.slice(0, cols)];
  for (let i = cols; i < l.length; i += cols - edge) out.push(' '.repeat(edge) + l.slice(i, i + cols - edge));
  return out;
}).join('\r\n');

/** The card of what the sandbox asks about this website says it, or that it cannot be read, and then names no other one. */
const ofWebsite = (says: string, host: string) => says === host || (says.startsWith('a website whose name Fleet cannot read whole') && HOSTS.every((h) => h === host || !says.includes(` ${h}»`)));

function round(seed: number): { typed: number; lone: number; wrong: string[]; stuck: string[] } {
  const rnd = numbers(seed), pick = <T>(of: readonly T[]): T => of[Math.floor(rnd() * of.length)];
  const q = new Questions(), info = { state: 'busy', limitHit: null } as SessionInfo, log: string[] = [], out = { typed: 0, lone: 0, wrong: [] as string[], stuck: [] as string[] };
  let now = Date.parse('2026-12-20T10:00:00.000Z'), rows = 60, cols = rule.length, asked = 0, plain = true, lostAt = -Infinity;
  const open: Array<Asks & { cut: number }> = [];
  const hook = (name: string, call: object) => { now += 50; q.hook(hookOutcome(info, { hook_event_name: name, ...call })!, now); };
  const draw = (screen: string) => { for (const ms of [130, 130]) { now += ms; q.see(classifyScreen(tall(narrow(screen, cols), rows).replaceAll('\r\n', '\n')), now); } };
  const says = (a: Asks) => (a.call ? `${a.call.tool_name} ${JSON.stringify(a.call.tool_input)}` : `the sandbox: ${a.host}`);
  const ask = () => { const a = { ...pick(ASKS), cut: pick([2, 3, 4, 8]) }; asked++; open.push(a); if (a.call) hook('PermissionRequest', a.call); log.push(`asks ${says(a)}`); };
  const size = (h: number, w: number) => { if (h !== rows || w !== cols) { rows = h; cols = w; now += 20; q.resized(now); log.push(`${w}x${h}`); } };
  const next = () => {
    const [a] = open.splice(0, 1);
    if (a.call && rnd() < 0.3) hook(rnd() < 0.8 ? 'PostToolUse' : 'PostToolUseFailure', a.call);
    if (rnd() < 0.5) { draw(BOX); if (rnd() < 0.5) { now += 900; q.see(q.screen!, now); } }
  };
  size(pick([60, 60, 9]), pick([60, 60, 45]));
  ask();
  for (let step = 0; step < 16 && (open.length || asked < 5); step++) {
    if (!open.length || (asked < 5 && rnd() < 0.35)) { ask(); continue; }
    const [a] = open;
    if (rnd() < 0.3) size(pick([60, 60, 12, 10, 9, 8, 7, 6]), pick([60, 60, 45, cols]));
    const more = rnd() < 0.15;
    const screen = a.screen(a.cut);
    // (An explanation that opens, or the same dialog after a key that was lost, looks like the next one where the title is off the screen, the command is
    // cut or the title is not the tool's name: that is answered in the terminal.)
    if (more) plain = false;
    draw(more ? explained(screen) : screen);
    log.push(`draws ${says(a)}, cut ${a.cut}${more ? ', explained' : ''}`);
    if (rnd() < 0.2) continue;
    if (rnd() < 0.35) { log.push('answered in the terminal'); next(); continue; }
    const card = q.card, its = a.call ? hookOutcome(info, { hook_event_name: 'PermissionRequest', ...a.call })!.asked! : { tool: NETWORK, summary: card && ofWebsite(card.summary, a.host!) ? card.summary : a.host! }, no = q.refusesAnswer(card ?? undefined, now);
    // (For 5 s after an answer a second one is refused, which would land in what comes next. And what the sandbox asks is known from its question alone: off a
    // screen of 7 lines, that is answered in the terminal.)
    if (asked === 1 && (a.call || q.screen!.permission) && now - lostAt >= 5000 && (plain || (rows === 60 && !/…(?:, |\)| \+|$)/m.test(screen.replace(/\r/g, ''))))) { out.lone++; if (no) out.stuck.push([...log, no].join('\n')); }
    if (no) { log.push('refused'); if (rnd() < 0.5) next(); continue; }
    out.typed++;
    if ((card!.tool !== its.tool || card!.summary !== its.summary)) out.wrong.push([...log, `the answer to ${card!.tool} ${card!.summary} went there`].join('\n'));
    q.answer(rnd() < 0.8, now);
    if (rnd() < 0.06) { lostAt = now; plain = false; log.push('answered on the card, the key is lost'); if (rnd() < 0.5) now += 5200; continue; }
    log.push('answered on the card');
    next();
  }
  return out;
}

test('whatever the order, the size of the terminal and who answers: no answer goes into the dialog of another question, and one alone can be answered', () => {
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
