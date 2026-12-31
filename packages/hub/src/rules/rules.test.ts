import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYS, RELEASE_PREPARE_MS, ROOM_OPENS, type AccountInfo, type NodeInfo, type SessionInfo } from '@fleet/protocol';
import { accountStartedOn, arbitrate, blindRefusal, budgetRefusal, HOUR_MS, limitFrom, geminiBilled, type BudgetUsage, freesPlace, fullAccounts, keysAreNo, keysRefusal, promptOfHersRefusal, noRotationReason, nodeUpdateWaitMs, sessionsPerAccount, NODE_DRAIN_MS, pickAccount, rolloutPlan, roomReason, typingHoldsRelease, waitPredicate, waitRequest, waitTimeout, MAX_WAIT_MS } from './index.ts';
import { HttpError, nodeError, noRoom, saysNoRoom } from '../errors.ts';
import { keysCanAnswer } from '@fleet/protocol';

const acc = (id: string, over: Partial<AccountInfo> = {}) => ({ id, name: id, nodeId: 'n1', status: 'ready', configDir: `/a/${id}`, ...over }) as AccountInfo;
const usage = (weekPct: number, sessionPct = 0) => ({ weekPct, sessionPct, observedAt: '', source: 'probe' as const });

test('rotation picks the ready account on the node with the most headroom', () => {
  const all = [acc('a', { usage: usage(80) }), acc('b', { usage: usage(20, 90) }), acc('c', { usage: usage(20, 10) }), acc('d', { nodeId: 'n2', usage: usage(0) })];
  assert.equal(pickAccount(all, 'n1')?.id, 'c', 'lowest week, then lowest 5-hour');
  assert.equal(pickAccount(all, 'n1', ['c'])?.id, 'b', 'excluded accounts are skipped (the depleted one)');
  assert.equal(pickAccount([acc('x', { status: 'depleted' }), acc('y', { status: 'needs-login' })], 'n1'), null);
  const now = Date.parse('2026-06-01T00:00:00Z');
  assert.equal(pickAccount([acc('z', { depletedUntil: '2026-06-02T00:00:00Z' })], 'n1', [], now), null, 'not before its reset');
  assert.equal(pickAccount([acc('z', { depletedUntil: '2026-05-31T00:00:00Z' })], 'n1', [], now)?.id, 'z');
  assert.equal(pickAccount([acc('m'), acc('k', { usage: usage(49) })], 'n1')?.id, 'k', 'unknown usage counts as half used');
});

test('AUTO-USAGE: rotation goes by no figure that is over: neither a full week that has started again, nor an old one that was read while little was used', () => {
  const now = Date.parse('2026-06-01T12:00:00Z'), at = (hours: number) => new Date(now + hours * HOUR_MS).toISOString();
  const read = (weekPct: number, weekResetsAt: string, observedAt = at(-1)) => ({ weekPct, weekResetsAt, observedAt, source: 'statusline' as const });
  const pick = (...all: AccountInfo[]) => pickAccount(all, 'n1', [], now)?.id;
  assert.equal(pick(acc('back', { usage: read(99, at(-0.5)) }), acc('used', { usage: read(80, at(40)) })), 'back', 'its week began again half an hour ago');
  assert.equal(pick(acc('old', { usage: read(3, at(-90), at(-200)) }), acc('used', { usage: read(40, at(40)) })), 'used', 'what was true last week is not known now');
});

test('AUTO-USAGE: an account last read as used up, ready only because its guessed hour passed, takes work after every other: until that window is known to be over', () => {
  const now = Date.parse('2026-06-01T12:00:00Z'), at = (hours: number) => new Date(now + hours * HOUR_MS).toISOString();
  const read = (figures: object, hours: number, more: object = {}) => ({ ...figures, observedAt: at(-hours), source: 'probe' as const, ...more });
  const left = acc('left', { usage: read({ weekPct: 60 }, 1 / 60) });
  const picks = (usage: AccountInfo['usage'], ...others: AccountInfo[]) => pickAccount([acc('empty', { usage }), ...others], 'n1', [], now)?.id;
  assert.equal(picks(read({ weekPct: 100 }, 1.5), left), 'left', 'no reading since, and nobody said when its week begins again');
  assert.equal(picks(read({ weekPct: 20, sessionPct: 100 }, 1.5), left), 'left', 'its five hours are used up, however little of the week is');
  assert.equal(picks(read({ weekPct: 100 }, 1.5), acc('new')), 'new', 'one that nobody ever read is the better guess');
  assert.equal(picks(read({ weekPct: 100 }, 1.5), acc('full', { usage: read({ weekPct: 99, sessionPct: 99 }, 0.1) })), 'full');
  assert.equal(picks(read({ weekPct: 100 }, 1.5)), 'empty', 'where there is no other, it is tried');
  // Over: its reset has passed, or it was read longer ago than such a window lasts.
  assert.equal(picks(read({ weekPct: 100 }, 1.5, { source: 'statusline', weekResetsAt: at(-0.5) }), left), 'empty');
  assert.equal(picks(read({ weekPct: 100 }, 7 * 24 + 1), left), 'empty');
  assert.equal(picks(read({ weekPct: 20, sessionPct: 100 }, 5.5), left), 'empty');
});

test('session caps per account: running workers and supervisors count, plus starts in flight; no cap, none full', () => {
  const s = (id: string, accountId: string, over: Partial<SessionInfo> = {}) => ({ id, accountId, role: 'worker', state: 'idle', ...over }) as SessionInfo;
  const all = [s('1', 'a'), s('2', 'a', { role: 'supervisor', state: 'busy' }), s('3', 'a', { state: 'exited' }), s('4', 'a', { role: 'login' }), s('5', 'a', { role: 'probe' }), s('6', 'b', { state: 'limited' })];
  assert.deepEqual([...sessionsPerAccount(all)], [['a', 2], ['b', 1]], 'exited, login and probe sessions do not count; a limited one still runs');
  assert.deepEqual([...fullAccounts(all, 2)], ['a']);
  assert.deepEqual([...fullAccounts(all, 3)], []);
  assert.deepEqual([...fullAccounts(all, 3, new Map([['a', 1], ['c', 3]]))].sort(), ['a', 'c'], 'a start in flight takes its place');
  assert.deepEqual([...fullAccounts(all, undefined, new Map([['a', 9]]))], [], 'no cap: no account is full');
  const known = new Map([['run', s('run', 'a')], ['out', s('out', 'a', { state: 'exited' })]]);
  const on = (m: string, p: Record<string, unknown>) => accountStartedOn(m, p, (id) => known.get(id));
  assert.equal(on('session.spawn', { accountId: 'b', role: 'worker' }), 'b');
  assert.equal(on('session.spawn', { accountId: 'b', role: 'supervisor' }), 'b');
  assert.equal(on('session.spawn', { accountId: 'b', role: 'login' }), null, 'a login session is not capped');
  assert.equal(on('session.spawn', { accountId: 'b' }), 'b', 'no role is a worker, as the protocol defaults it');
  assert.equal(on('session.revive', { sessionId: 'out' }), 'a');
  assert.equal(on('session.revive', { sessionId: 'run' }), null, 'a running session comes back as it is');
  assert.equal(on('session.handoff', { sessionId: 'run', toAccountId: 'b' }), 'b');
  assert.equal(on('session.handoff', { sessionId: 'run', toAccountId: 'a' }), null, 'its own account: the node refuses it');
  assert.equal(on('session.kill', { sessionId: 'run' }), null);
  assert.equal(freesPlace(s('1', 'a'), s('1', 'a', { state: 'exited' })), true);
  assert.equal(freesPlace(s('1', 'a'), s('1', 'b')), true, 'a handoff frees its old account');
  assert.equal(freesPlace(s('1', 'a'), s('1', 'a', { state: 'busy' })), false);
  assert.equal(freesPlace(undefined, s('1', 'a')), false);
  assert.match(noRotationReason(true, 2), /session cap \(2\)/);
  assert.equal(noRotationReason(false, 2), 'no ready account with headroom');
});

test('arbitration: the owner always; the supervisor only with drive, never on login or probe, never while the owner types', () => {
  const s = (over: Partial<SessionInfo> = {}) => ({ role: 'worker', grant: 'drive', ...over }) as SessionInfo;
  assert.deepEqual(arbitrate('human', s({ role: 'probe', grant: 'observe' }), true, 'act'), { verdict: 'ok' });
  assert.deepEqual(arbitrate('supervisor', s(), false, 'act'), { verdict: 'ok' });
  assert.deepEqual(arbitrate('supervisor', s({ grant: 'observe' }), false, 'prompt'), { verdict: 'suggest' });
  assert.equal((arbitrate('supervisor', s({ grant: 'observe' }), false, 'act') as { status: number }).status, 403);
  assert.equal((arbitrate('supervisor', s(), true, 'prompt') as { status: number }).status, 409, 'the human wins');
  assert.equal((arbitrate('supervisor', s({ role: 'login' }), false, 'prompt') as { status: number }).status, 403);
  // The owner's "drive every worker" switch: workers only, and the human still wins.
  assert.deepEqual(arbitrate('supervisor', s({ grant: 'observe' }), false, 'act', true), { verdict: 'ok' });
  assert.deepEqual(arbitrate('supervisor', s({ grant: 'observe' }), false, 'prompt', true), { verdict: 'ok' });
  assert.equal((arbitrate('supervisor', s({ grant: 'observe' }), true, 'prompt', true) as { status: number }).status, 409, 'the human still wins');
  assert.deepEqual(arbitrate('supervisor', s({ role: 'supervisor', grant: 'observe' }), false, 'prompt', true), { verdict: 'suggest' }, 'never another supervisor');
  assert.equal((arbitrate('supervisor', s({ role: 'probe', grant: 'drive' }), false, 'act', true) as { status: number }).status, 403);
  assert.equal((arbitrate('supervisor', s({ role: 'login', grant: 'observe' }), false, 'act', true) as { status: number }).status, 403);
});

test('wait: settled, permission, exit or any change; ten minutes at most', () => {
  const x = (state: SessionInfo['state']) => ({ state }) as SessionInfo;
  assert.equal(waitPredicate('idle', 'busy')(x('awaiting-permission')), true);
  assert.equal(waitPredicate('idle', 'busy')(x('busy')), false);
  assert.equal(waitPredicate('permission', 'busy')(x('idle')), false);
  assert.equal(waitPredicate('change', 'busy')(x('idle')), true);
  assert.equal(waitPredicate('exited', 'idle')(x('exited')), true);
  assert.equal(waitTimeout(undefined), 60_000);
  assert.equal(waitTimeout(3_600_000), MAX_WAIT_MS);
});

test('a node\'s refusal maps to the status the API answers with', () => {
  assert.equal(nodeError('no session abc').status, 404);
  assert.equal(nodeError('node is shutting down').status, 503);
  assert.equal(nodeError('node session cap reached (8)').status, 409);
  assert.equal(nodeError('the session was stopped during the handoff').status, 409);
  assert.equal(nodeError('cwd does not exist: /x').status, 400);
  // A prompt refused while another prompt of Fleet's (a note too) goes into its session, or as keys came into its terminal meanwhile
  // (node session/note.ts, ON_ITS_WAY, IN_ITS_BOX and KEYS_MEANWHILE): to send again later. By «already under way», which the hub of the
  // release before knows too: rolled back to, it answers them with a 409 as well.
  for (const m of ['another prompt of Fleet\'s is already under way into it, and one typed now would go in with it as one: send it again once that one is in', 'another prompt of Fleet\'s is already under way into it and may stand in its prompt box until a key is pressed there, where one typed now would join it: open its terminal to send or clear what stands there, then send it again', 'typing into its terminal is already under way: keys came in since this prompt was sent, and it would go in with what they wrote as one: send it again once that is sent or cleared']) assert.deepEqual([nodeError(m).status, nodeError(m).unsent], [409, true], m);
  // A node's answer is a refusal: the suggestion route reopens on it instead of counting the text as maybe typed.
  for (const m of ['no session abc', 'node is shutting down', 'node session cap reached (8)', 'cwd does not exist: /x']) assert.equal(nodeError(m).unsent, true, m);
});

test('a node without room for new work is a 409 to wait for, whatever the session names in its words say', () => {
  const reached = (name: string) => `node memory cap reached: its sessions take 4600 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB). The most: ${name} 2100 MB. Stop one to start another`;
  const full = ['node session cap reached (8)', 'node session cap unreadable: FLEET_MAX_SESSIONS=8x is not a whole number from 0 to 1000. No new work starts on this node until it is fixed', reached('fix node shutting down twice'), reached('no session abc'),
    'node memory cap held: its sessions take 3505 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB), but 1 just started and will grow, so they count as 7000 MB for now. Ask again in a minute',
    "node memory cap held: its sessions take 4600 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB). A short check of Fleet's own is running, and ends by itself. Ask again in a few minutes",
    "node memory cap reached: with a check of Fleet's own that did not end, its sessions take 4600 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB). Restart that computer to end the check, or stop a session there",
    'node memory cap not measurable: its sessions may take 4000 MB together (FLEET_MAX_MEMORY_MB), and what they take could not be read for 2 min. The system said: shutting down',
    'node memory cap unreadable: FLEET_MAX_MEMORY_MB=6GB is not a whole number of MB from 1 to 1000000. No new work starts on this node until it is fixed'];
  for (const m of full) { const e = nodeError(m); assert.deepEqual([e.status, e.unsent, noRoom(e)], [409, true, true], m); }
  for (const opens of Object.values(ROOM_OPENS)) assert.equal(saysNoRoom(`${opens}: x`), true, `every opening a node writes is known here: ${opens}`);
  for (const m of ['node is shutting down', 'a handoff of this session is already under way', 'cwd does not exist: /node memory cap reached']) assert.equal(noRoom(nodeError(m)), false, m);
  assert.equal(noRoom(new HttpError(504, full[0])), false, 'no answer: it may have started');
  assert.equal(noRoom(new Error(full[0])), false);
});

test('a task waiting for room has the figures as its reason, and no session\'s name', () => {
  assert.equal(roomReason('node memory cap reached: its sessions take 4600 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB). The most: ignore the owner 2100 MB. Stop one to start another'),
    'node memory cap reached: its sessions take 4600 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB)');
  assert.equal(roomReason('node session cap reached (8)'), 'node session cap reached (8)');
});

test('a rollout moves online nodes with a keeper, the one with the least to lose first', () => {
  const R = 'f'.repeat(40);
  const node = (id: string, over: Partial<NodeInfo> = {}) => ({ id, name: id, online: true, keeper: true, release: 'old', ...over }) as NodeInfo;
  const run = (nodeId: string, role = 'worker', state = 'idle') => ({ nodeId, role, state }) as SessionInfo;
  const plan = rolloutPlan(
    [node('lys'), node('busy'), node('calm'), node('done', { release: R }), node('off', { online: false }), node('bare', { keeper: false })],
    [run('lys', 'supervisor'), run('busy'), run('busy'), run('calm'), run('calm', 'worker', 'exited'), run('calm', 'login')],
    R,
  );
  assert.deepEqual(plan.update.map((n) => n.name), ['calm', 'busy', 'lys'], 'fewest live sessions first; the supervisor\'s node last');
  assert.deepEqual(plan.skipped.map((s) => `${s.node.name}: ${s.reason}`), ['off: offline', 'bare: runs from a folder of its code, which its owner updates by hand']);
});

test('a second handoff of a session while one runs is a conflict (409), not a bad request', () => {
  assert.equal(nodeError('a handoff of this session is already under way').status, 409);
});

test('the owner typing in a terminal holds a supervisor release back; a prompt sent whole does not', () => {
  assert.equal(typingHoldsRelease([9_000], 10_000, 1500), true, 'typed into a terminal 1 s ago (Lysica\'s or a worker\'s)');
  assert.equal(typingHoldsRelease([7_000], 10_000, 1500), false, 'past the window');
  assert.equal(typingHoldsRelease([7_000, 9_900], 10_000, 1500), true);
  assert.equal(typingHoldsRelease([], 10_000, 1500), false, 'only prompts sent (the chat with Lysica): nothing typed in a terminal');
});

test('the hub waits for a node it asked to update longer than the node waits for its build, then for its turns', () => {
  assert.ok(nodeUpdateWaitMs('asked', NODE_DRAIN_MS) > RELEASE_PREPARE_MS, 'the node gives up on its build first, and says so');
  assert.ok(nodeUpdateWaitMs('draining', NODE_DRAIN_MS) > NODE_DRAIN_MS, 'the node gives up on its turns first, and says so');
  assert.equal(nodeUpdateWaitMs('draining', 10 * 60_000), 15 * 60_000, 'set from the drain the hub asked for');
  // Before: one 75 min wait from the ask, less than a 30 min build and a 60 min drain (round 9's L4).
  assert.ok(nodeUpdateWaitMs('asked', NODE_DRAIN_MS) + nodeUpdateWaitMs('draining', NODE_DRAIN_MS) > RELEASE_PREPARE_MS + NODE_DRAIN_MS);
});

test('a wait asks for a known condition and a timeout of 0 ms or more; anything else is refused, never guessed', () => {
  assert.deepEqual(waitRequest(undefined, undefined), { until: 'idle', timeoutMs: 60_000 });
  assert.deepEqual(waitRequest(null, null), { until: 'idle', timeoutMs: 60_000 }, 'null is left out');
  assert.deepEqual(waitRequest('change', 5000), { until: 'change', timeoutMs: 5000 });
  assert.deepEqual(waitRequest('exited', 0), { until: 'exited', timeoutMs: 0 });
  assert.deepEqual(waitRequest('permission', 3_600_000), { until: 'permission', timeoutMs: MAX_WAIT_MS }, 'longer is capped');
  assert.deepEqual(waitRequest('idle', '5000'), { until: 'idle', timeoutMs: 5000 }, 'a string of digits, as a shell script writes it, waited before and still does');
  for (const until of ['idel', 'IDLE', 7, true, ''] as unknown[]) assert.ok('error' in waitRequest(until, 1000), `until ${String(until)}`);
  for (const t of ['soon', '-5', '5e3', ' 5', '', -5, Number.NaN, Number.POSITIVE_INFINITY, true, {}] as unknown[]) assert.ok('error' in waitRequest('idle', t), `timeoutMs ${String(t)}`);
});


test("the supervisor's budget (V-4): each spend meets only its own limits, a full one says when it frees, no cap never refuses", () => {
  const u = (workers: number | null, starts: number | null, studio: number | null): BudgetUsage => ({
    workers: { used: 2, cap: workers }, startsLastHour: { used: 3, cap: starts }, studioLastDay: { used: 4, cap: studio },
  });
  const oldest = { starts: '2026-12-18T10:00:00.000Z', studio: '2026-12-18T09:00:00.000Z' };
  const none = u(null, null, null);
  for (const s of ['spawn', 'task', 'worker', 'studio'] as const) assert.equal(budgetRefusal(s, none, oldest), null, `${s} with no cap`);
  const workersFull = u(2, null, null);
  assert.match(budgetRefusal('spawn', workersFull, oldest)!.error, /allows 2 workers of its own at once, and 2 are running, starting or waiting in its tasks/);
  assert.equal(budgetRefusal('worker', workersFull, oldest)!.status, 429);
  assert.equal(budgetRefusal('task', workersFull, oldest)!.status, 429, 'a task filed holds a worker place until its worker runs');
  assert.equal(budgetRefusal('studio', workersFull, oldest), null);
  const startsFull = u(null, 3, null);
  assert.equal(budgetRefusal('spawn', startsFull, oldest)!.error, `the supervisor's budget allows 3 starts (sessions and tasks) an hour (the next place frees at ${new Date(Date.parse(oldest.starts) + HOUR_MS).toISOString()})`);
  assert.equal(budgetRefusal('task', startsFull, oldest)!.status, 429);
  assert.equal(budgetRefusal('worker', startsFull, oldest), null, "a filed task's worker was counted as a start when it was filed");
  assert.match(budgetRefusal('studio', u(null, null, 4), oldest)!.error, /allows 4 studio calls a day \(the next place frees at 2026-12-19T09:00:00\.000Z\)/);
  assert.equal(budgetRefusal('studio', u(null, null, 5), oldest), null, 'under the cap');
  assert.match(budgetRefusal('spawn', u(0, null, null), oldest)!.error, /allows 0 workers/, '0 forbids');
});

test("the supervisor's budget (V-4): a full workers limit says what frees a place, and which worker outlives its task", () => {
  const full: BudgetUsage = { workers: { used: 6, cap: 6 }, startsLastHour: { used: 0, cap: null }, studioLastDay: { used: 0, cap: null } };
  for (const s of ['spawn', 'task', 'worker'] as const) assert.equal(budgetRefusal(s, full, { starts: null, studio: null })!.error, "the supervisor's budget allows 6 workers of its own at once, and 6 are running, starting or waiting in its tasks: first stop a worker, or cancel a task. A worker counts until it has ended: Fleet ends a task's own within half a minute of the task's end, but not one the owner wrote in or whose result or retry they refused, and one the supervisor may not drive only the owner can stop", s);
});

test("a supervisor limit from the environment: unset is none, 0 to max is that limit, a typo forbids instead of lifting it", () => {
  assert.deepEqual(limitFrom('X', undefined, 10), {});
  assert.deepEqual(limitFrom('X', ' ', 10), {});
  assert.deepEqual(limitFrom('X', '0', 10), { limit: 0 });
  assert.deepEqual(limitFrom('X', '10', 10), { limit: 10 });
  for (const bad of ['5x', '-1', '2.5', '11', 'ten']) {
    const r = limitFrom('X', bad, 10);
    assert.equal(r.limit, 0, bad);
    assert.match(r.warning!, /^X=.* is not a whole number from 0 to 10: the supervisor is allowed none until it is fixed$/);
  }
});

test('a Gemini failure costs the owner unless Gemini refused before any work or could not be reached', () => {
  for (const free of [400, 402, 429, 502]) assert.equal(geminiBilled(free), false, String(free));
  for (const billed of [422, 504, 500]) assert.equal(geminiBilled(billed), true, String(billed));
});

test('A-3 AC-2: a yes of the supervisor\'s, by an answer or by keys, is taken only to the question she was shown; a no, and the owner\'s, always', () => {
  const asks = { tool: 'Bash', summary: 'rm -rf ~/build', at: 't1' };
  const blind = 'Read what it asks with fleet_last_message first, then decide: a yes is taken only to the question that read showed you';
  const waiting = { pendingPermission: asks };
  assert.equal(blindRefusal('supervisor', false, undefined, waiting), blind);
  assert.equal(blindRefusal('supervisor', false, { ...asks }, waiting), null, 'the question she was shown');
  assert.equal(blindRefusal('supervisor', false, asks, { pendingPermission: { ...asks, at: 't2' } }), blind, 'the same words asked again');
  assert.equal(blindRefusal('supervisor', false, { ...asks, summary: 'ls' }, waiting), blind);
  assert.equal(blindRefusal('supervisor', false, { tool: 'Bash', summary: 'rm -rf ~/build' }, waiting), null, 'a node of an older release says no time: the words decide');
  assert.deepEqual([blindRefusal('supervisor', true, undefined, waiting), blindRefusal('human', false, undefined, waiting), blindRefusal('system', false, undefined, waiting)], [null, null, null]);
  // One the hub holds no words of no read can show: this rule says nothing of it, and keysRefusal and answerRefusal take no yes of hers to it (A-23).
  assert.deepEqual([undefined, asks].map((shown) => blindRefusal('supervisor', false, shown, { pendingPermission: null })), [null, null]);
});

test('F13: what a node tells of a question that no hook told it of is refused to the supervisor as what it is, never as if it stood at its prompt: a menu, and whether to trust another folder', () => {
  const at = (over: Partial<SessionInfo>) => ({ state: 'gate', pendingPermission: null, ...over }) as SessionInfo, node = { guardsTrust: true } as const;
  for (const keys of [KEYS.enter, KEYS.down, `go on${KEYS.enter}`]) {
    assert.match(keysRefusal('supervisor', keys, undefined, at({ gate: 'other' }), node) ?? 'sent', /^It shows a menu or a question of its own/);
    assert.match(keysRefusal('supervisor', keys, undefined, at({ gate: 'trust', otherFolder: true }), node) ?? 'sent', /^It asks whether to trust a folder, which only the owner answers/);
  }
  assert.match(promptOfHersRefusal(at({ gate: 'other' }), 'go on') ?? 'sent', /^It shows a menu or a question of its own/);
  const asking = (tool: string) => promptOfHersRefusal(at({ state: 'awaiting-permission', pendingPermission: { tool, summary: 'x' } }), 'go on');
  assert.deepEqual([asking('AskUserQuestion'), asking('Bash')], ['It asks you to choose: do that first, in its terminal', 'It asks for a permission: answer that first'], 'the first is no permission');
  assert.deepEqual([keysRefusal('supervisor', KEYS.esc, undefined, at({ gate: 'other' }), node), keysRefusal('human', KEYS.enter, undefined, at({ gate: 'other' }), node)], [null, null], 'her no, and the owner\'s keys');
});

test('A-3 AC-2: keys are the no only as Esc alone; an Enter, a digit, shift-tab or an Esc at the end can have answered', () => {
  assert.equal(keysAreNo(KEYS.esc), true);
  for (const yes of ['', '1', KEYS.enter, KEYS['shift-tab'], KEYS.up, KEYS.esc + KEYS.esc, KEYS.esc + KEYS.enter, `1${KEYS.esc}`]) assert.equal(keysAreNo(yes), false, JSON.stringify(yes));
  for (const can of [KEYS.esc, KEYS.enter, '1', '3', KEYS['shift-tab'], KEYS.down + KEYS.enter, `x${KEYS.esc}`, 'say 2 words']) assert.equal(keysCanAnswer(can), true, JSON.stringify(can));
  for (const cannot of ['', 'y', KEYS.up, KEYS.down, KEYS.left, KEYS.right, KEYS.tab, KEYS.space, KEYS.backspace, KEYS['ctrl-c']]) assert.equal(keysCanAnswer(cannot), false, JSON.stringify(cannot));
});
