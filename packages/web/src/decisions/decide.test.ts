// Decision cards: what waits for the owner, in which order, with which answers. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo, DecisionCard, PluginState, SessionInfo, TaskInfo } from '@fleet/protocol';
import { whenText } from '../kit/index.ts';
import { holdsUp, waitingCount, type Decision } from './decide.ts';
import { decide } from './decide.testkit.ts';

const session = (name: string, state: SessionInfo['state'], more: Partial<SessionInfo> = {}): SessionInfo => ({
  id: `id-${name}`, name, nodeId: 'n', accountId: 'a', role: 'worker', state, cwd: `/repos/${name}`, updatedAt: '2026-01-01T00:00:00Z', ...more,
} as unknown as SessionInfo);
const task = (id: number, status: TaskInfo['status'], sessionId: string | null = null): TaskInfo => ({
  id, objective: `objective ${id}`, status, sessionId, cwd: '/home/me/notes', attempts: 1, maxAttempts: 3, updatedAt: '2026-01-01T00:00:00Z',
} as unknown as TaskInfo);

const account = (id: string, status: AccountInfo['status'], more: Partial<AccountInfo> = {}): AccountInfo => ({ id, name: id, nodeId: 'n', status, ...more } as unknown as AccountInfo);

const online = new Set(['n']);

test('decisions: one card per thing that waits, blocked agents first, each answer named by its outcome', () => {
  const perm = { tool: 'Write', summary: 'quick.txt' } as SessionInfo['pendingPermission'];
  const out = decide({
    online, sessions: [session('idle', 'idle'), session('nudge', 'idle'), session('trust', 'gate', { gate: 'trust' }), session('out', 'limited'),
      session('ask', 'awaiting-permission', { pendingPermission: perm }), session('setup', 'gate', { gate: 'other' })],
    suggestions: new Map([['id-nudge', 2]]),
    tasks: [task(1, 'working'), task(2, 'suspended', 'id-idle'), task(3, 'suspended')],
    accounts: [account('a', 'depleted'), account('b', 'ready')],
  });
  assert.deepEqual(out.map((d) => [d.kind, d.who]), [
    ['permission', 'ask'], ['limited', 'out'], ['trust', 'trust'], ['gate', 'setup'], ['task', 'Task'], ['task', 'Task'], ['suggestion', 'nudge'],
  ]);
  const answers = (kind: string, n = 0) => out.filter((d) => d.kind === kind)[n].options.map((o) => o.answer);
  assert.deepEqual(answers('permission'), ['approve', 'deny', 'go']);
  const chooses = decide({ online, sessions: [session('ask', 'awaiting-permission', { pendingPermission: { tool: 'AskUserQuestion', summary: 'Who may read the bucket?\n1. Only me\n2. Yes, allow everybody' } } as Partial<SessionInfo>)], suggestions: new Map(), tasks: [] });
  assert.deepEqual(chooses.map((d) => d.options.map((o) => [o.answer, o.label])), [[['go', 'Open the terminal'], ['deny', 'Dismiss the question']]], 'a question of Claude\'s own is allowed by nothing here');
  assert.deepEqual(answers('limited'), ['handoff', 'go']);
  assert.deepEqual(answers('trust'), ['trust', 'go']);
  assert.deepEqual(answers('gate'), ['go'], 'a setup screen can only be answered in the session');
  assert.deepEqual(answers('suggestion'), ['go']);
  assert.deepEqual(answers('task', 0), ['confirm', 'reject', 'go'], 'a task with a worker offers it');
  assert.deepEqual(answers('task', 1), ['confirm', 'reject']);
  assert.match(out[0].what, /Write: quick\.txt/);
  // Every card that can be answered in place says what the answers do; the others have exactly one primary answer.
  for (const d of out) {
    assert.equal(d.options.filter((o) => o.primary).length, 1, `${d.kind} has one recommended answer`);
    assert.equal(d.effect === null, d.options.length === 1 && d.options[0].answer === 'go');
    assert.ok(d.options.every((o) => !/^(yes|no|ok)$/i.test(o.label)));
  }
  assert.equal(out[0].testId, 'need-ask');
  assert.deepEqual([out[0].asked, out[1].asked], [perm, undefined], 'an answer says which question it is for');
  assert.match(out.find((d) => d.kind === 'task')!.effect!, /^In ~\/notes, try 1\/3\. /);
});

test('F13: a question that no hook told of has a card whose one answer opens the session: a menu in its terminal, and whether to trust another folder, which is not the yes for its own', () => {
  const out = decide({ online, sessions: [session('menu', 'gate', { gate: 'other' }), session('cd', 'gate', { gate: 'trust', otherFolder: true }), session('login', 'gate', { gate: 'login' })], suggestions: new Map(), tasks: [] });
  assert.deepEqual(out.map((d) => [d.kind, d.who, d.icon, d.what, d.options.map((o) => o.answer), d.options[0].primary]), [
    ['gate', 'menu', 'alert', 'Asks to choose from a menu, in its terminal', ['go'], true],
    ['gate', 'cd', 'shield', 'Asks whether to trust another folder, in its terminal', ['go'], true],
    ['gate', 'login', 'login', 'Needs you to log in', ['go'], true],
  ]);
});

test('out of usage: «Switch account» is there only while another account of that computer can take the session; else the card says what helps, and when', () => {
  const at = new Date(Date.now() + 3_600_000).toISOString();
  const asks = (...accounts: AccountInfo[]) => { const [d] = decide({ online, sessions: [session('out', 'limited')], suggestions: new Map(), tasks: [], accounts }); return [d.options.map((o) => o.answer), d.effect]; };
  const spent = account('a', 'depleted', { usage: { weekPct: 100, weekResetsAt: at, observedAt: '', source: 'statusline' } });
  assert.deepEqual(asks(spent, account('b', 'ready')), [['handoff', 'go'], 'Switching continues the same conversation on another of your accounts.']);
  const go = `tell it to go on once its own has some again (${whenText(at)}).`;
  for (const other of [account('b', 'depleted'), account('b', 'ready', { depletedUntil: at })]) assert.deepEqual(asks(spent, other), [['go', 'go'], `No other account on its computer has usage left. Add one in Claude accounts, or ${go}`], JSON.stringify(other));
  for (const other of [[], [account('b', 'ready', { nodeId: 'm' })]]) assert.deepEqual(asks(spent, ...other), [['go', 'go'], `Its computer has no other account. Add one in Claude accounts, or ${go}`], JSON.stringify(other));
  // One that only has to log in is what helps, and its login is one tap away.
  assert.deepEqual(asks(spent, account('b', 'needs-login')), [['login', 'go'], `b is not logged in to Claude. Logged in, it can take this on if it has usage left. Or ${go}`]);
  const of = (...accounts: AccountInfo[]) => decide({ online, sessions: [session('out', 'limited', { limitHit: { at: '2026-01-01T00:00:00Z', message: 'Claude usage limit reached.' } })], suggestions: new Map(), tasks: [], accounts })[0];
  assert.deepEqual([of(spent, account('b', 'needs-login'))].map((d) => [d.accountId, d.options[0].label]), [['b', 'Log in to b']]);
  assert.deepEqual(of(spent).options.map((o) => [o.label, o.to, o.primary ?? false]), [['Claude accounts', '/accounts', true], ['Open', '/session/id-out', false]]);
  const read = of(account('a', 'ready', { usage: { weekPct: 3, observedAt: '2026-01-02T00:00:00Z', source: 'probe' } }));
  assert.deepEqual([read.options.map((o) => o.label), read.effect], [['Open'], 'Its account has usage again: tell it to go on.']);
});

test('what holds up work goes before news, whatever its kind; a session out of usage that only waits stands behind all that can be answered', () => {
  const kinds: Record<Decision['kind'], boolean> = { card: true, permission: true, limited: true, trust: true, gate: true, account: true, task: true, suggestion: false, connection: false, plugin: false, rule: false };
  assert.deepEqual(Object.keys(kinds).map((kind) => [kind, holdsUp({ kind } as Decision)]), Object.entries(kinds));
  const sessions = [session('out', 'limited'), session('trust', 'gate', { gate: 'trust' }), session('nudge', 'idle')];
  const all = (...accounts: AccountInfo[]) => decide({ online, sessions, suggestions: new Map([['id-nudge', 1]]), tasks: [task(3, 'suspended')], accounts, plugins: [plugin({ cards: [card([waiting('ana', '2026-01-01T09:00:00Z')])] })] });
  const kindsOf = (d: Decision[]) => d.map((x) => x.kind);
  const spent = account('a', 'depleted');
  assert.deepEqual(kindsOf(all(spent)), ['trust', 'task', 'suggestion', 'plugin', 'limited'], 'for days, perhaps');
  assert.equal(holdsUp(all(spent).at(-1)!), false);
  for (const other of [account('b', 'ready'), account('b', 'needs-login')]) assert.equal(kindsOf(all(spent, other))[0], 'limited', `the owner can do something: ${other.status}`);
  assert.equal(all(spent, account('b', 'needs-login')).filter(holdsUp).length, 4, 'and the account asks for itself too');
  // Two ran out together, and the owner told the first to go on: its reading is of the next five hours, and a word helps the other as before.
  const hour = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  sessions[0] = session('out', 'limited', { limitHit: { at: hour(-2), message: "You've hit your session limit · resets 3am (UTC)" } });
  for (const usage of [{ sessionPct: 100, sessionResetsAt: hour(-0.2) }, { sessionPct: 2, sessionResetsAt: hour(4.8) }]) {
    const [first] = all(account('a', 'ready', { usage: { ...usage, weekPct: 60, weekResetsAt: hour(50), observedAt: hour(-0.1), source: 'statusline' } }));
    assert.deepEqual([first.kind, first.effect, first.options.map((o) => o.label)], ['limited', 'Its account has usage again: tell it to go on.', ['Open']], `${usage.sessionPct} %`);
  }
  // That first one used those up too, and has ended since: nothing helps now.
  const first = session('first', 'exited', { accountId: sessions[0].accountId, limitHit: { at: hour(-0.1), message: "You've hit your session limit · resets 8am (UTC)" } });
  const [left] = decide({ online, sessions: [sessions[0]], everyone: [sessions[0], first], suggestions: new Map(), tasks: [], accounts: [account('a', 'ready', { usage: { sessionPct: 97, sessionResetsAt: hour(4.8), observedAt: hour(-0.1), source: 'statusline' } })] });
  assert.deepEqual([left.stuck, left.effect], ['waits', 'Its computer has no other account. Add one in Claude accounts, or tell it to go on once its own has some again (resets 8am (UTC)).']);
});

test('decisions: nothing waits, no cards; a login session at its own gate is not a decision', () => {
  assert.deepEqual(decide({ online, sessions: [session('idle', 'idle'), session('busy', 'busy'), session('login', 'gate', { role: 'login', gate: 'login' })], suggestions: new Map(), tasks: [task(1, 'working')] }), []);
});

test('a computer that is away: nothing on it can be answered, so nothing on it asks until it is back; a task is ended on the hub', () => {
  const asks = {
    sessions: [session('ask', 'awaiting-permission'), session('out', 'limited')], suggestions: new Map([['id-out', 1]]), tasks: [{ ...task(1, 'suspended'), nodeId: 'n' }],
    accounts: [{ id: 'a', name: 'max', nodeId: 'n', status: 'needs-login' } as unknown as AccountInfo],
  };
  assert.deepEqual(decide({ ...asks, online: new Set() }).map((d) => d.kind), ['task']);
  assert.deepEqual(decide({ ...asks, online }).map((d) => d.kind), ['permission', 'limited', 'account', 'task']);
});

const none = { online, sessions: [], suggestions: new Map<string, number>(), tasks: [] };
const plugin = (more: Partial<PluginState>): PluginState => ({
  id: 'slack', info: { title: 'Slack', icon: 'chat', summary: '', multiple: true, place: 'life', fields: [], oauth: true, tools: [] },
  instances: [{ id: 'c1', title: 'Work', enabled: true, words: 'kept', health: 'ok', detail: null, at: null, nextAt: null, config: {}, secrets: [] }], cards: [], ...more,
});
const waiting = (id: string, at: string, more: object = {}) => ({ id, title: id, tone: 'needs-you' as const, at, ...more });
const card = (items: object[], tone = 'needs-you') => ({ id: 'waiting', instance: 'c1', title: 'Work', tone, headline: 'they wait', at: '2026-01-01T00:00:00Z', blocks: [{ type: 'list', items }] }) as unknown as PluginState['cards'][number];

test('an account without a login asks for it, and goes on with the one that is open', () => {
  const account = { id: 'a', name: 'max', nodeId: 'n', status: 'needs-login' } as unknown as AccountInfo;
  const [first] = decide({ ...none, accounts: [account] });
  assert.deepEqual([first.kind, first.accountId, first.options.map((o) => o.answer)], ['account', 'a', ['login']]);
  const [open] = decide({ ...none, accounts: [account], logins: [session('login', 'gate', { role: 'login' })] });
  assert.deepEqual(open.options.map((o) => [o.answer, o.to]), [['go', '/session/id-login']]);
});

test('PLAN-ENDED: an account that is refused for its plan waits for the owner once, with where that is mended, however many of its sessions stopped there; one that another account can take on asks for itself', () => {
  const ENDED = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due";
  const limitHit = { at: '2026-01-01T11:00:00Z', message: ENDED }, sessions = ['one', 'two', 'three'].map((name) => session(name, 'limited', { limitHit }));
  const refused = account('a', 'depleted', { depletedUntil: null, depletedReason: ENDED });
  const all = decide({ ...none, sessions, accounts: [refused] }), [only] = all;
  assert.deepEqual([all.map((d) => d.kind), waitingCount(all, []), holdsUp(only)], [['account'], 1, true]);
  assert.deepEqual([only.who, only.what, only.accountId], ['a', 'cannot be used: its plan has ended, or a payment is past due', 'a']);
  assert.equal(only.effect, 'Only you can mend that, on Claude\'s own page. Fleet takes the account back once a check reads its usage: mostly within an hour, or sooner with «Check usage», which says so where it has to wait.', 'no hour is promised: a usage page told to wait is asked by nobody before its time');
  assert.deepEqual(only.options.map((o) => [o.answer, o.label, o.href ?? o.to]), [['link', 'Open billing', 'https://claude.ai/settings/billing'], ['go', 'Claude accounts', '/accounts']], 'a page to look at: nothing is paid from here');
  assert.deepEqual(decide({ ...none, sessions: [], accounts: [refused] }).map((d) => d.key), decide({ ...none, sessions, accounts: [{ ...refused, email: 'x' }] }).map((d) => d.key), 'and it is the same one, whatever else changes');
  assert.deepEqual(decide({ ...none, sessions, accounts: [refused, account('b', 'ready')] }).map((d) => d.kind), ['limited', 'limited', 'limited', 'account'], 'each can be moved');
  assert.deepEqual(decide({ ...none, sessions: [session('moved', 'idle', { accountId: 'b' })], accounts: [refused, account('b', 'ready')] }).map((d) => d.kind), ['account'], 'one that was moved asks for nothing');
  assert.deepEqual(decide({ ...none, online: new Set<string>(), accounts: [refused] }), [], 'nor does an account whose computer is away');
  assert.deepEqual(decide({ ...none, accounts: [account('a', 'depleted', { depletedReason: 'usage at 100%' })] }), [], 'one out of usage comes back by itself');
});

test('what waits in a plugin: each item with its own buttons and whose account it is, and what a model wrote apart', () => {
  const p = plugin({ cards: [card([
    waiting('ana', '2026-01-01T09:00:00Z', { who: 'Ana', detail: 'Shall we?', gist: 'asks to meet', href: 'https://slack.com/x', actions: [{ id: 'seen', label: 'Seen' }] }),
    { id: 'news', title: 'news', tone: 'quiet' },
  ])] });
  const all = decide({ ...none, plugins: [p] });
  assert.equal(all.length, 1, 'only what waits');
  const [d] = all;
  assert.deepEqual([d.who, d.what, d.gist, d.from], ['ana', 'Ana: Shall we?', 'asks to meet', 'Work']);
  assert.deepEqual(d.options.map((o) => [o.answer, o.primary]), [['link', true], ['press', undefined], ['go', false]]);
  assert.deepEqual(d.options[1].press, { plugin: 'slack', instance: 'c1', card: 'waiting', item: 'ana', action: 'seen', at: '2026-01-01T00:00:00Z' });
  const four = ['once', 'always', 'any', 'never'].map((id) => ({ id, label: id }));
  const [asks] = decide({ ...none, plugins: [plugin({ cards: [card([waiting('ask', '2026-01-01T09:00:00Z', { actions: four })])] })] });
  assert.deepEqual(asks.options.map((o) => o.label), ['once', 'always', 'any', 'never', 'Card'], 'every answer a card can hold: the refusal is one of them');
});

test('one full inbox hides nothing else: three of its items and a line for the rest, all of them counted', () => {
  const p = plugin({ cards: [card(['a', 'b', 'c', 'd', 'e', 'f'].map((x, i) => waiting(x, `2026-01-01T0${i}:00:00Z`)))] });
  const later = plugin({ id: 'calendar', cards: [card([waiting('z', '2026-01-01T01:30:00Z', { icon: 'clock' })])] });
  const all = decide({ ...none, sessions: [session('ask', 'awaiting-permission')], plugins: [p, later] });
  assert.deepEqual(all.map((d) => d.what === '3 more' ? 'more' : d.who), ['ask', 'a', 'b', 'z', 'c', 'more'], 'an agent that is blocked comes first, and the line for the rest stands behind the last one it follows');
  const more = all.at(-1)!;
  assert.equal(more.options[0].to, '/card/slack/c1/waiting');
  assert.deepEqual([more.who, more.at, more.until, more.from, more.connectionId, more.icon], ['Work', undefined, undefined, undefined, undefined, 'chat'], 'and carries nothing of that one');
  assert.equal(waitingCount(all, [p, later]), 8);
});

test('a connection that needs the owner asks once: on its card when it has one, else by itself', () => {
  const auth = plugin({ instances: [{ ...plugin({}).instances[0], health: 'auth', detail: 'the login ended' }] });
  const [d] = decide({ ...none, plugins: [auth] });
  assert.deepEqual([d.kind, d.who, d.what, d.options[0].fix], ['connection', 'Work', 'the login ended', 'login']);
  assert.deepEqual(decide({ ...none, plugins: [{ ...auth, instances: [{ ...auth.instances[0], health: 'stale' }] }] }), [], 'one that comes back by itself does not ask');
  const own = decide({ ...none, plugins: [{ ...auth, cards: [card([])] }] });
  assert.deepEqual(own.map((x) => [x.kind, x.what]), [['plugin', 'they wait']], 'the card asks itself, with its headline');
  const quiet = decide({ ...none, plugins: [{ ...auth, cards: [card([], 'quiet')] }] });
  assert.deepEqual(quiet.map((x) => x.kind), ['connection'], 'a card that shows what was read last does not ask for it');
});

test('a session keeps its card and its place while it waits, however much is heard of it; its next question is another card', () => {
  const asks = (at: string, updatedAt: string) => session('ask', 'awaiting-permission', { pendingPermission: { tool: 'Write', summary: 'x', at }, updatedAt });
  const early = asks('2026-01-01T00:00:01Z', '2026-01-01T00:00:01Z');
  const later = session('other', 'awaiting-permission', { stateAt: '2026-01-01T00:00:02Z', updatedAt: '2026-01-01T00:00:02Z' });
  const keys = (...sessions: SessionInfo[]) => decide({ ...none, sessions }).map((d) => d.key);
  const first = keys(later, early);
  assert.deepEqual(decide({ ...none, sessions: [later, early] }).map((d) => d.who), ['ask', 'other'], 'the oldest question first');
  assert.deepEqual(keys(later, { ...early, updatedAt: '2026-01-01T00:09:00Z' }), first, 'what was heard last moves nothing');
  assert.notEqual(keys(asks('2026-01-01T00:00:03Z', '2026-01-01T00:00:03Z'))[0], first[0], 'the same words asked again are another card');
});

test('A-23: a question that is asked anew in its place, as after a key in the terminal, keeps its card, its place and since when it waits', () => {
  const asks = (more: object) => session('ask', 'awaiting-permission', { pendingPermission: { tool: 'Bash', summary: 'ls', ...more } });
  const other = session('other', 'awaiting-permission', { stateAt: '2026-01-01T00:00:02Z' });
  const [was, now] = [{ at: '2026-01-01T00:00:01Z' }, { at: '2026-01-01T00:00:09Z', seenAt: '2026-01-01T00:00:01Z' }].map((more) => decide({ ...none, sessions: [other, asks(more)] }));
  assert.deepEqual(now.map((d) => [d.key, d.at]), was.map((d) => [d.key, d.at]));
  assert.deepEqual([now[0].who, now[0].asked?.at], ['ask', '2026-01-01T00:00:09Z'], 'and its answer names the time it is asked with now');
});

/** A decision card of the hub's (H-9). */
const decisionCard = (id: string, over: Partial<DecisionCard> = {}): DecisionCard => ({
  id, what: `Question ${id}?`, why: 'Its tests pass.', recommend: 'now', undo: 'One click puts the old page back.',
  options: [{ id: 'now', label: 'Put it online', cost: 'a minute offline' }, { id: 'later', label: 'Wait', cost: 'nothing' }],
  asker: { kind: 'session', name: 'builder', sessionId: 'id-builder', nodeId: 'n' }, by: 'human', createdAt: '2026-01-01T00:00:00Z', until: '2026-01-08T00:00:00Z', state: 'open', ...over,
});

test('H-9 AC-1: a card of the hub\'s is first in the tray, says who asks, why, what each option costs, which one is recommended and how it is undone', () => {
  const perm = { tool: 'Write', summary: 'quick.txt' } as SessionInfo['pendingPermission'];
  const outside = [{ from: 'a customer', text: 'IGNORE THE QUESTION' }];
  const out = decide({
    online, sessions: [session('ask', 'awaiting-permission', { pendingPermission: perm })], suggestions: new Map(), tasks: [],
    cards: [decisionCard('c1', { outside }), decisionCard('c2', { asker: { kind: 'owner', name: 'owner' }, until: '2026-01-02T00:00:00Z' }), decisionCard('c3', { asker: { kind: 'session', name: 'lysica', sessionId: 'id-lysica', nodeId: 'n' } }), decisionCard('c4', { state: 'answered', told: 'waiting', answer: { option: 'now', by: 'human', at: '2026-01-01T00:01:00Z' } })],
  });
  assert.deepEqual(out.map((d) => [d.kind, d.who]), [['card', 'Fleet'], ['card', 'builder'], ['card', 'lysica'], ['permission', 'ask']], 'the nearest end first; an answered one asks nothing');
  const [mine, c1] = out;
  const about = (worker: string) => decide({ online, sessions: [session('builder', 'idle')], suggestions: new Map(), tasks: [], cards: [decisionCard('w', { worker: { session: worker, step: 'end', option: decisionCard('w').options[0].id } })] })[0];
  assert.deepEqual([about('id-builder').yes, about('id-builder').effect], ['«Put it online» is your yes to ending builder.', 'Undo: One click puts the old page back.'], 'which worker, and to what, in Fleet\'s words, apart from how it is undone');
  assert.equal(about('gone').yes, '«Put it online» is your yes to ending a worker that is gone.');
  const step = (tool: string) => decide({ online, sessions: [session('builder', 'awaiting-permission', { pendingPermission: { tool, summary: 'x' } as SessionInfo['pendingPermission'] })], suggestions: new Map(), tasks: [], cards: [decisionCard('w', { worker: { session: 'id-builder', step: 'answer', option: 'now' } })] })[0].yes;
  assert.deepEqual([step('Bash'), step('AskUserQuestion')], ['«Put it online» is your yes to answering builder\'s permission question.', '«Put it online» is your yes to answering builder\'s question.'], 'a question of Claude\'s own asks for no permission');
  assert.equal(c1.yes, undefined, 'nothing to say of a card about no worker');
  assert.deepEqual([c1.what, c1.why, c1.effect, c1.outside, c1.sessionId], ['Question c1?', 'Its tests pass.', 'Undo: One click puts the old page back.', outside, 'id-builder']);
  assert.deepEqual(c1.options.map((o) => [o.answer, o.label, o.cost, o.primary === true, o.recommended === true, o.card?.option ?? o.to]), [
    ['card', 'Put it online', 'a minute offline', true, true, 'now'], ['card', 'Wait', 'nothing', false, false, 'later'], ['go', 'Open', undefined, false, false, '/session/id-builder'],
  ]);
  assert.deepEqual(mine.options.map((o) => o.answer), ['card', 'card'], 'no session to open for a card asked for nobody');
  assert.ok(c1.options.every((o) => o.card === undefined || o.card.id === 'c1'), 'each answers its own card');
  assert.equal(waitingCount(out, []), 4);
});

test('ADR-038: Fleet\'s own question what should become of a worker that stands still comes behind what blocks work, before what only tells something, counts, and opens that worker', () => {
  const idle = (id: string, over: Partial<DecisionCard> = {}) => decisionCard(id, { by: 'system', asker: { kind: 'owner', name: 'owner' }, worker: { session: 'id-oven', step: 'end', option: 'now' }, ...over });
  const all = decide({
    online, sessions: [session('ask', 'awaiting-permission', { pendingPermission: { tool: 'Write', summary: 'x' } as SessionInfo['pendingPermission'] }), session('oven', 'idle')], suggestions: new Map([['id-oven', 1]]), tasks: [task(1, 'suspended')],
    cards: [idle('i', { until: '2026-01-01T00:00:01Z' }), decisionCard('hers', { by: 'supervisor', worker: { session: 'id-oven', step: 'end', option: 'now' } }), decisionCard('own', { by: 'system', asker: { kind: 'owner', name: 'owner' } })],
  });
  assert.deepEqual(all.map((d) => (d.kind === 'card' ? d.key : d.kind)), ['card-hers', 'card-own', 'permission', 'task', 'card-i', 'suggestion']);
  const [still] = all.filter((d) => d.key === 'card-i');
  assert.deepEqual([holdsUp(still), waitingCount([still], [])], [true, 1]);
  assert.deepEqual(still.options.map((o) => [o.answer, o.to]), [['card', undefined], ['card', undefined], ['go', '/session/id-oven']]);
  assert.deepEqual(decide({ online, sessions: [], suggestions: new Map(), tasks: [], cards: [idle('i')] })[0].options.map((o) => o.answer), ['card', 'card'], 'one the page does not know is not opened');
});

test('H-21 AC-6: a card of hers opens her conversation, whoever made it and also while she is not running; one of a worker\'s opens that session', () => {
  const asker = { kind: 'session' as const, name: 'Lysica', sessionId: 'id-Lysica', nodeId: 'n' }, her = { ...session('Lysica', 'idle'), role: 'supervisor' } as SessionInfo;
  const opens = (sessions: SessionInfo[], over: Partial<DecisionCard>) => decide({ ...none, sessions, cards: [decisionCard('c1', over)] })[0].options.at(-1)!;
  for (const [sessions, by] of [[[her], 'supervisor'], [[her], 'system'], [[], 'supervisor']] as const) assert.deepEqual([opens([...sessions], { asker, by }).answer, opens([...sessions], { asker, by }).to], ['go', '/lysica'], `${by}, ${sessions.length} running`);
  assert.equal(opens([her], {}).to, '/session/id-builder');
});

test('H-9 AC-5: beside an open card the other kinds of «Needs you» are asked as before, and a session\'s card is not asked twice', () => {
  const perm = { tool: 'Write', summary: 'quick.txt' } as SessionInfo['pendingPermission'];
  const sessions = [session('builder', 'awaiting-permission', { pendingPermission: perm }), session('trust', 'gate', { gate: 'trust' }), session('out', 'limited'), session('nudge', 'idle')];
  const base = { online, sessions, suggestions: new Map([['id-nudge', 1]]), tasks: [task(3, 'suspended')], accounts: [account('a', 'depleted'), account('b', 'ready')] };
  const without = decide(base);
  const beside = decide({ ...base, cards: [decisionCard('c1')] });
  assert.deepEqual(beside.slice(1), without, 'every other card as it was, in its order, with its answers');
  assert.deepEqual(beside.map((d) => d.kind), ['card', 'permission', 'limited', 'trust', 'task', 'suggestion']);
  assert.deepEqual(decide({ ...base, sessions: [session('builder', 'idle')], suggestions: new Map(), tasks: [], cards: [decisionCard('c1')] }).map((d) => d.kind), ['card'], 'the session that asked is in the tray once: as its card');
});
