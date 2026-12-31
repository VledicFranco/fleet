// What keeps Lysica awake (ADR-008), decision by decision: nothing while one is running, retire the older of two, answer
// the folder question only for a folder the owner let her into, wait while computers report in or while her computer is
// briefly offline, revive her own session (keeping her conversation) before starting a new one, move it when her
// account has no headroom, and start her where she lived last.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo, NodeInfo, SessionInfo } from '@fleet/protocol';
import { addToList, campKey, handoffRefusal, keepBackoffMs, letIn, planKeep, readLaunched, readList, readSuperseded, retiredRunning, staleLaunch, startsTooFast, supersedable, type KeepInput } from './index.ts';

const NOW = Date.parse('2026-12-14T12:00:00Z');
const node = (id: string, online = true, lastSeen = '2026-12-14T12:00:00Z'): NodeInfo => ({ id, name: id, online, roots: [`/${id}/root`], lastSeen } as unknown as NodeInfo);
const acc = (id: string, nodeId: string, extra: Partial<AccountInfo> = {}): AccountInfo => ({ id, nodeId, name: id, status: 'ready', ...extra } as AccountInfo);
const lys = (id: string, nodeId: string, extra: Partial<SessionInfo> = {}): SessionInfo =>
  ({ id, nodeId, accountId: `${nodeId}-a`, role: 'supervisor', name: 'Lysica', state: 'idle', gate: null, cwd: `/${nodeId}/root`, createdAt: '2026-12-14T10:00:00Z', updatedAt: '2026-12-14T10:00:00Z', ...extra } as SessionInfo);

function input(p: Partial<KeepInput> & { nodes: NodeInfo[] }): KeepInput {
  return {
    sessions: [], accounts: p.nodes.map((n) => acc(`${n.id}-a`, n.id)), reported: new Set(p.nodes.filter((n) => n.online).map((n) => n.id)),
    booting: false, asleep: false, retired: new Set(), humanActive: new Set(), trusted: new Set(), current: null, startedAt: 0, now: NOW, strandedGraceMs: 120_000, ...p,
  };
}

test('one Lysica running: nothing to do; two: the one the owner types into stays, else the one at work, else the one used last', () => {
  const a = lys('a', 'n1');
  assert.deepEqual(planKeep(input({ nodes: [node('n1')], sessions: [a] })), { do: 'nothing', session: a });
  // b was started elsewhere while a's computer slept, and the owner talked to b since.
  const b = lys('b', 'n2', { createdAt: '2026-12-14T11:00:00Z', updatedAt: '2026-12-14T11:50:00Z' });
  const pair = { nodes: [node('n1'), node('n2')], sessions: [a, b] };
  const plan = planKeep(input(pair));
  assert.ok(plan.do === 'retire' && plan.why === 'duplicate' && plan.keep?.id === 'b' && plan.retire.map((s) => s.id).join() === 'a');
  const busy = planKeep(input({ ...pair, sessions: [{ ...a, state: 'busy' }, b] }));
  assert.ok(busy.do === 'retire' && busy.keep?.id === 'a');
  const typing = planKeep(input({ ...pair, sessions: [a, { ...b, state: 'busy' }], humanActive: new Set(['a']) }));
  assert.ok(typing.do === 'retire' && typing.keep?.id === 'a', 'the one the owner is typing into always stays');
});

test('a retired session is never revived nor counted; one still running is listed for stopping first', () => {
  const old = lys('old', 'n1', { state: 'exited' });
  assert.equal(planKeep(input({ nodes: [node('n1')], sessions: [old], retired: new Set(['old']) })).do, 'spawn');
  const lingering = lys('old', 'n1');
  assert.equal(planKeep(input({ nodes: [node('n1')], sessions: [lingering], retired: new Set(['old']) })).do, 'spawn', 'the fresh start does not wait on it');
  assert.deepEqual(retiredRunning([lingering, lys('cur', 'n1')], [node('n1')], new Set(['old']), new Set(['n1'])), [lingering]);
  assert.deepEqual(retiredRunning([lys('old', 'n2')], [node('n2', false)], new Set(['old']), new Set(['n2'])), [], 'not on an offline computer');
  assert.deepEqual(retiredRunning([lingering], [node('n1')], new Set(['old']), new Set()), [], 'not before its computer has reported again');
});

test('her account is out and her computer has no other with headroom: she waits there, not a new conversation elsewhere', () => {
  const mine = lys('a', 'n1', { state: 'exited' });
  const plan = planKeep(input({ nodes: [node('n1'), node('n2')], sessions: [mine], accounts: [acc('n1-a', 'n1', { status: 'depleted', depletedUntil: '2999-01-01T00:00:00Z' }), acc('n2-a', 'n2')] }));
  assert.ok(plan.do === 'wait' && /n1/.test(plan.reason) && /start her afresh/.test(plan.reason));
});

test('a session her computer lists and the hub cannot read may be her: nobody is started beside it, unless it is a worker, retired, on a computer that is away, or ended while another is her current one', () => {
  const mine = lys('a', 'n1', { state: 'exited' });
  const at = (unread: KeepInput['unread'], more: Partial<Parameters<typeof input>[0]> = {}) => planKeep(input({ nodes: [node('n1'), node('n2')], sessions: [mine], unread, ...more })).do;
  assert.equal(at([]), 'revive');
  assert.equal(at([{ id: 'x', nodeId: 'n2', role: 'supervisor' }]), 'wait', 'also on another computer than the one she was last on');
  assert.equal(at([{ id: 'x', nodeId: 'n1' }]), 'wait', 'a role that cannot be told may be hers');
  assert.equal(at([{ id: 'x', nodeId: 'n1', role: 'worker' }]), 'revive');
  assert.equal(at([{ id: 'x', nodeId: 'n1', role: 'supervisor' }], { retired: new Set(['x']) }), 'revive');
  assert.equal(at([{ id: 'x', nodeId: 'n2', role: 'supervisor' }], { nodes: [node('n1'), node('n2', false)] }), 'revive');
  assert.equal(at([{ id: 'x', nodeId: 'n2', role: 'supervisor' }], { sessions: [lys('b', 'n1')] }), 'nothing', 'she runs where she can be read');
  const ended = { id: 'x', nodeId: 'n2', role: 'supervisor', state: 'exited' } as const;
  assert.equal(at([ended], { current: { id: 'x', nodeId: 'n2' } }), 'wait', 'ended, and her current one: her conversation is in it');
  assert.equal(at([ended]), 'wait', 'ended, and none remembered: it may be the one');
  assert.equal(at([ended], { current: { id: 'a', nodeId: 'n1' } }), 'revive', 'ended, and another is her current one');
  assert.equal(at([ended], { current: { id: 'x', nodeId: 'n2' }, retired: new Set(['x']) }), 'revive');
});

test('put to sleep by the owner: a running Lysica is retired, and none is started', () => {
  const a = lys('a', 'n1');
  assert.deepEqual(planKeep(input({ nodes: [node('n1')], sessions: [a], asleep: true })), { do: 'retire', keep: null, retire: [a], why: 'asleep' });
  assert.deepEqual(planKeep(input({ nodes: [node('n1')], asleep: true })), { do: 'rest' });
  assert.deepEqual(planKeep(input({ nodes: [node('n1')], sessions: [lys('x', 'n1', { state: 'exited' })], asleep: true })), { do: 'rest' });
});

test('a worker or another supervisor name is not her', () => {
  const plan = planKeep(input({ nodes: [node('n1')], sessions: [lys('w', 'n1', { role: 'worker' }), lys('s', 'n1', { name: 'supervisor' })] }));
  assert.equal(plan.do, 'spawn');
});

test('the folder question is answered only for a folder the owner let her into', () => {
  const gated = lys('a', 'n1', { state: 'gate', gate: 'trust' });
  assert.equal(planKeep(input({ nodes: [node('n1')], sessions: [gated] })).do, 'nothing');
  assert.equal(planKeep(input({ nodes: [node('n1')], sessions: [gated], trusted: new Set([campKey('n1', '/n1/root')]) })).do, 'trust');
  assert.equal(planKeep(input({ nodes: [node('n1')], sessions: [{ ...gated, gate: 'login' }], trusted: new Set([campKey('n1', '/n1/root')]) })).do, 'nothing');
  assert.equal(planKeep(input({ nodes: [node('n1')], sessions: [{ ...gated, otherFolder: true }], trusted: new Set([campKey('n1', '/n1/root')]) })).do, 'nothing', 'another folder than her camp, as a /cd of hers asks about (F13)');
});

test('a folder the owner let her into is the same one when its computer spells it in other letters, not on another computer or on Linux', () => {
  const before = new Set([campKey('n1', 'c:\\Users\\me\\ZZ-root'), campKey('n1', '/home/me/Camp')]);
  const now = { nodeId: 'n1', cwd: 'C:\\Users\\me\\zz-Root' };
  assert.equal(letIn(before, now, 'win32 x64'), true);
  assert.equal(letIn(before, { ...now, cwd: `${now.cwd}\\inside` }, 'win32 x64'), false);
  assert.equal(letIn(before, { ...now, nodeId: 'n2' }, 'win32 x64'), false);
  assert.equal(letIn(before, { nodeId: 'n1', cwd: '/home/me/camp' }, 'linux x64'), false);
  assert.equal(letIn(before, { nodeId: 'n1', cwd: '/home/me/Camp' }), true, 'a computer that never said its system');
  const gated = lys('a', 'n1', { state: 'gate', gate: 'trust', cwd: now.cwd });
  assert.equal(planKeep(input({ nodes: [{ ...node('n1'), os: 'win32 x64' }], sessions: [gated], trusted: before })).do, 'trust');
});

test('waits while the hub boots or a computer has not reported its sessions', () => {
  assert.equal(planKeep(input({ nodes: [node('n1')], booting: true })).do, 'wait');
  assert.equal(planKeep(input({ nodes: [node('n1')], reported: new Set() })).do, 'wait');
});

test('her computer went offline: wait a grace period, then start her elsewhere', () => {
  const away = lys('a', 'n1');
  const nodes = [node('n1', false, '2026-12-14T11:59:30Z'), node('n2')];
  const plan = planKeep(input({ nodes, sessions: [away] }));
  assert.equal(plan.do, 'wait');
  assert.match(plan.do === 'wait' ? plan.reason : '', /n1.*offline/);
  const later = planKeep(input({ nodes: [node('n1', false, '2026-12-14T11:50:00Z'), node('n2')], sessions: [away] }));
  assert.deepEqual(later, { do: 'spawn', nodeId: 'n2', accountId: 'n2-a', cwd: '/n2/root', supersede: [{ id: 'a', nodeId: 'n1' }] }, 'the new conversation supersedes the stranded one');
});

test('her session exited: revived on her account, so her conversation goes on', () => {
  const asleep = lys('a', 'n1', { state: 'exited' });
  assert.deepEqual(planKeep(input({ nodes: [node('n1')], sessions: [asleep] })), { do: 'revive', session: asleep });
});

test('her account is out of usage: her session moves to one with headroom; with none, she waits', () => {
  const asleep = lys('a', 'n1', { state: 'exited' });
  const accounts = [acc('n1-a', 'n1', { depletedUntil: '2026-12-14T15:00:00Z' }), acc('n1-b', 'n1')];
  assert.deepEqual(planKeep(input({ nodes: [node('n1')], sessions: [asleep], accounts })), { do: 'move', session: asleep, accountId: 'n1-b' });
  const none = planKeep(input({ nodes: [node('n1')], sessions: [asleep], accounts: [acc('n1-a', 'n1', { status: 'needs-login' })] }));
  assert.equal(none.do, 'wait');
});

test('PLAN-ENDED: her account is refused for its plan: she goes on on another of that computer, never on the refused one; with none she waits, and it is said why', () => {
  const depletedReason = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due";
  const asleep = lys('a', 'n1', { state: 'exited' }), refused = (id: string) => acc(id, 'n1', { status: 'depleted', depletedUntil: null, depletedReason });
  const plan = (...accounts: AccountInfo[]) => planKeep(input({ nodes: [node('n1'), node('n2')], sessions: [asleep], accounts: [...accounts, acc('n2-a', 'n2')] }));
  assert.deepEqual(plan(refused('n1-a'), acc('n1-b', 'n1')), { do: 'move', session: asleep, accountId: 'n1-b' });
  assert.deepEqual(plan(acc('n1-a', 'n1'), refused('n1-b')), { do: 'revive', session: asleep });
  for (const others of [[], [refused('n1-b')]]) assert.deepEqual(plan(refused('n1-a'), ...others), { do: 'wait', reason: 'her account\'s plan has ended or is unpaid, and no other on n1 has headroom for her; she resumes when one does, or start her afresh' });
  const first = planKeep(input({ nodes: [node('n1')], accounts: [refused('n1-a'), acc('n1-b', 'n1')] }));
  assert.ok(first.do === 'spawn' && first.accountId === 'n1-b', 'nor is she started there');
});

test('AUTO-USAGE: her account was read as used up and is ready by a guessed hour alone: she moves to one with some left, and goes on there where none has', () => {
  const asleep = lys('a', 'n1', { state: 'exited' });
  const read = (figures: object, minutes: number) => ({ usage: { ...figures, observedAt: new Date(NOW - minutes * 60_000).toISOString(), source: 'probe' } }) as Partial<AccountInfo>;
  const does = (own: Partial<AccountInfo>, other: Partial<AccountInfo> | null, full: string[] = []) => {
    const plan = planKeep(input({ nodes: [node('n1')], sessions: [asleep], accounts: [acc('n1-a', 'n1', own), ...(other ? [acc('n1-b', 'n1', other)] : [])], full: new Set(full) }));
    return plan.do === 'move' ? plan.accountId : plan.do;
  };
  const empty = read({ weekPct: 100 }, 90);
  assert.equal(does(empty, read({ weekPct: 60 }, 1)), 'n1-b', 'she would stop at her first turn, and be moved then');
  assert.equal(does(read({ weekPct: 20, sessionPct: 100 }, 90), {}), 'n1-b', 'her five hours, and one that nobody ever read is the better guess');
  assert.equal(does(empty, null), 'revive', 'no other there: her own is tried');
  assert.equal(does(empty, read({ weekPct: 100 }, 80)), 'revive', 'the other may be empty still too');
  assert.equal(does(empty, read({ weekPct: 60 }, 1), ['n1-b']), 'revive', 'the other is at its session cap');
  assert.equal(does(empty, { ...read({ weekPct: 60 }, 1), status: 'needs-login' }), 'revive');
  assert.equal(does(read({ weekPct: 97 }, 1), read({ weekPct: 3 }, 1)), 'revive', 'nearly used up is not used up: she stays where she was');
  assert.equal(does(read({ weekPct: 100 }, 8 * 24 * 60), read({ weekPct: 3 }, 1)), 'revive', 'that week is over');
});

test('an account at its session cap (H-3) is never hers: her session moves off it, and a new start skips it', () => {
  const asleep = lys('a', 'n1', { state: 'exited' });
  const accounts = [acc('n1-a', 'n1'), acc('n1-b', 'n1')];
  assert.deepEqual(planKeep(input({ nodes: [node('n1')], sessions: [asleep], accounts, full: new Set(['n1-a']) })), { do: 'move', session: asleep, accountId: 'n1-b' });
  const stuck = planKeep(input({ nodes: [node('n1')], sessions: [asleep], accounts, full: new Set(['n1-a', 'n1-b']) }));
  assert.ok(stuck.do === 'wait' && /session cap/.test(stuck.reason), 'every account full: she waits on her computer, and the cap is named');
  const fresh = planKeep(input({ nodes: [node('n1')], accounts, full: new Set(['n1-a']) }));
  assert.ok(fresh.do === 'spawn' && fresh.accountId === 'n1-b');
  const none = planKeep(input({ nodes: [node('n1')], accounts, full: new Set(['n1-a', 'n1-b']) }));
  assert.ok(none.do === 'wait' && /session cap/.test(none.reason));
  const depleted = planKeep(input({ nodes: [node('n1')], sessions: [asleep], accounts: [acc('n1-a', 'n1', { status: 'needs-login' })] }));
  assert.ok(depleted.do === 'wait' && !/session cap/.test(depleted.reason), 'without full accounts the reason stays usage');
});

test('a retired session is not revived: she starts afresh where she lived', () => {
  const asleep = lys('a', 'n2', { state: 'exited' });
  const plan = planKeep(input({ nodes: [node('n1'), node('n2')], sessions: [asleep], retired: new Set(['a']) }));
  assert.deepEqual(plan, { do: 'spawn', nodeId: 'n2', accountId: 'n2-a', cwd: '/n2/root', supersede: [] });
});

test('no computer online, or no account with headroom: wait and say why', () => {
  const off = planKeep(input({ nodes: [node('n1', false)] }));
  assert.ok(off.do === 'wait' && /no computer/.test(off.reason));
  const broke = planKeep(input({ nodes: [node('n1')], accounts: [acc('x', 'n1', { status: 'needs-login' })] }));
  assert.ok(broke.do === 'wait' && /no account/.test(broke.reason));
});

test('trusted camps round-trip; bad settings read as none; back-off doubles to five minutes', () => {
  const raw = addToList(addToList(null, 'n1\n/a'), 'n1\n/a');
  assert.deepEqual([...readList(raw)], ['n1\n/a']);
  assert.equal(readList('not json').size, 0);
  // A superseded session without its computer would wait for that computer for ever (supersedable).
  assert.deepEqual(readSuperseded(JSON.stringify([{ id: 'x' }, { id: 'y', nodeId: 'n1' }, null, { id: 3, nodeId: 'n1' }, { id: 'z', nodeId: 7 }])), [{ id: 'y', nodeId: 'n1' }]);
  assert.deepEqual(readSuperseded('not json'), []);
  assert.deepEqual(readSuperseded('{}'), []);
  assert.deepEqual([0, 1, 2, 3, 10].map(keepBackoffMs), [0, 5_000, 10_000, 20_000, 300_000]);
  assert.equal(startsTooFast([NOW - 50_000, NOW - 20_000], NOW), false);
  assert.equal(startsTooFast([NOW - 50_000, NOW - 20_000, NOW - 1_000], NOW), true, 'three starts inside a minute');
  assert.equal(startsTooFast([NOW - 90_000, NOW - 20_000, NOW - 1_000], NOW), false);
});

test('a handoff the keeper would undo at once is refused: Lysica asleep, or a retired session of hers; workers never', () => {
  const her = lys('a', 'n1');
  assert.equal(handoffRefusal(her, { asleep: false, retired: new Set() }), null);
  assert.match(handoffRefusal(her, { asleep: true, retired: new Set() }) ?? '', /asleep/);
  assert.match(handoffRefusal(her, { asleep: false, retired: new Set(['a']) }) ?? '', /retired/);
  assert.equal(handoffRefusal({ ...her, role: 'worker' }, { asleep: true, retired: new Set(['a']) }), null);
});

test('after a hub restart her session on a computer that is away is known from lysica.current: she waits 2 minutes for it', () => {
  // The hub lists no session of hers (the laptop has not reported since the restart); it went offline a minute ago.
  const nodes = [node('desk'), node('laptop', false, '2026-12-14T11:59:00Z')];
  const plan = planKeep(input({ nodes, current: { id: 'x', nodeId: 'laptop' } }));
  assert.ok(plan.do === 'wait' && /laptop/.test(plan.reason));
  // Offline for longer than the grace: she starts on a computer that is on (a new conversation, the one exception).
  const later = planKeep(input({ nodes: [node('desk'), node('laptop', false, '2026-12-14T11:00:00Z')], current: { id: 'x', nodeId: 'laptop' } }));
  assert.equal(later.do, 'spawn');
  // A restarted hub: the laptop's saved lastSeen is from yesterday, but this hub started a minute ago; she still waits.
  const restarted = planKeep(input({ nodes: [node('desk'), node('laptop', false, '2026-12-13T09:00:00Z')], current: { id: 'x', nodeId: 'laptop' }, startedAt: NOW - 60_000 }));
  assert.ok(restarted.do === 'wait' && /laptop/.test(restarted.reason));
  // Her listed session exited on a computer that then went offline: waited for too.
  const exitedAway = planKeep(input({ nodes: [node('desk'), node('laptop', false, '2026-12-14T11:59:00Z')], sessions: [lys('x', 'laptop', { state: 'exited' })], current: { id: 'x', nodeId: 'laptop' } }));
  assert.ok(exitedAway.do === 'wait' && /laptop/.test(exitedAway.reason));
  // A retired current session is not waited for.
  assert.equal(planKeep(input({ nodes, current: { id: 'x', nodeId: 'laptop' }, retired: new Set(['x']) })).do, 'spawn');
});

test('only her current conversation continues: an older one left behind is never revived in its place', () => {
  // x was left on the laptop when the keeper started y on the desk (x was superseded then). Had it not been: with the
  // desk away now and x exited on the laptop, the plan revives her current session's computer first, never x.
  const nodes = [node('laptop'), node('desk', false, '2026-12-14T11:00:00Z')];
  const x = lys('x', 'laptop', { state: 'exited', createdAt: '2026-12-14T08:00:00Z' });
  const y = lys('y', 'desk', { createdAt: '2026-12-14T10:00:00Z' });
  const plan = planKeep(input({ nodes, sessions: [x, y], current: { id: 'y', nodeId: 'desk' } }));
  assert.ok(plan.do === 'spawn' && plan.supersede.some((s) => s.id === 'x') && plan.supersede.some((s) => s.id === 'y'), JSON.stringify(plan));
  // With x retired (as the keeper does once that spawn succeeds), it is never revived: a new start supersedes nothing more.
  assert.deepEqual(planKeep(input({ nodes, sessions: [x], retired: new Set(['x']), current: { id: 'y', nodeId: 'desk' }, startedAt: 0 })),
    { do: 'spawn', nodeId: 'laptop', accountId: 'laptop-a', cwd: '/laptop/root', supersede: [{ id: 'y', nodeId: 'desk' }] });
  // A bad saved last-seen does not skip the wait.
  const bad = planKeep(input({ nodes: [node('desk'), { ...node('laptop', false), lastSeen: 'garbage' }], current: { id: 'z', nodeId: 'laptop' }, startedAt: NOW - 60_000 }));
  assert.equal(bad.do, 'wait');
});

test('a session on a computer that has not reported since it connected is not judged: no duplicate retired, no sleep stop', () => {
  const a = lys('a', 'n1');
  const b = lys('b', 'n2', { createdAt: '2026-12-14T11:00:00Z', updatedAt: '2026-12-14T11:50:00Z' });
  const nodes = [node('n1'), node('n2')];
  // n2 is online but its sessions have not arrived: the hub's list for it may be stale, so nothing is retired on it.
  assert.deepEqual(planKeep(input({ nodes, sessions: [a, b], reported: new Set(['n1']) })), { do: 'nothing', session: a });
  assert.deepEqual(planKeep(input({ nodes, sessions: [b], reported: new Set(['n1']), asleep: true })), { do: 'rest' });
});

test('superseded sessions are judged on what their computers reported: retire, keep (reported running), or pending', () => {
  const x = lys('x', 'laptop');
  const gone = lys('g', 'attic', { state: 'exited' });
  const nodes = [node('laptop'), node('attic')];
  const X = { id: 'x', nodeId: 'laptop' }, G = { id: 'g', nodeId: 'attic' }, U = { id: 'u', nodeId: 'attic' };
  const both = new Set(['laptop', 'attic']);
  assert.deepEqual(supersedable([X, G, U], [x, gone], nodes, both, new Set()), { retire: [X, G, U], pending: [] }, 'running untouched: an old conversation never comes back on its own');
  assert.deepEqual(supersedable([X, G, U], [x, gone], nodes, both, new Set(['x'])), { retire: [G, U], pending: [] }, 'typed into: left to the duplicate rule');
  assert.deepEqual(supersedable([X], [x], [node('laptop', false)], new Set(), new Set()), { retire: [], pending: [X] }, 'away: waits for its report');
  // A restarted hub loads the laptop offline and lists nothing on it: still waiting, never retired on that.
  assert.deepEqual(supersedable([X], [], [node('laptop', false)], new Set(), new Set()), { retire: [], pending: [X] });
  // Reconnected but not reported: its listed state (idle) may be stale, so it is neither kept nor retired yet.
  assert.deepEqual(supersedable([X], [x], nodes, new Set(['attic']), new Set()), { retire: [], pending: [X] });
  // After a hub restart the hub does not list x at all: its computer online but not reported keeps it pending.
  assert.deepEqual(supersedable([X], [], nodes, new Set(['attic']), new Set()), { retire: [], pending: [X] });
});

test('two of hers running: the one typed into stays, else her current one, before the one at work or used last', () => {
  const nodes = [node('n1'), node('n2')];
  const old = lys('old', 'n1', { state: 'awaiting-permission', updatedAt: '2026-12-14T11:59:00Z' });
  const cur = lys('cur', 'n2', { updatedAt: '2026-12-14T10:00:00Z' });
  const both = new Set(['n1', 'n2']);
  assert.deepEqual(planKeep(input({ nodes, sessions: [old, cur], reported: both, current: { id: 'cur', nodeId: 'n2' } })),
    { do: 'retire', keep: cur, retire: [old], why: 'duplicate' });
  assert.deepEqual(planKeep(input({ nodes, sessions: [old, cur], reported: both, current: { id: 'cur', nodeId: 'n2' }, humanActive: new Set(['old']) })),
    { do: 'retire', keep: old, retire: [cur], why: 'duplicate' });
});

test('her launch is stale when this hub did not give this session this launch, and is acted on only between turns', () => {
  const s = { id: 'her', state: 'idle' } as SessionInfo;
  const none = new Set<string>();
  assert.equal(staleLaunch(s, { id: 'her', fp: 'f1' }, 'f1', none), false, 'launched with this: current');
  assert.equal(staleLaunch(s, { id: 'her', fp: 'f0' }, 'f1', none), true, 'an older charter');
  assert.equal(staleLaunch(s, { id: 'other', fp: 'f1' }, 'f1', none), true, 'the record is another session\'s');
  assert.equal(staleLaunch(s, null, 'f1', none), true, 'no record (a session from before it was kept)');
  assert.equal(staleLaunch({ ...s, state: 'busy' }, null, 'f1', none), false, 'mid-turn: never');
  assert.equal(staleLaunch(s, null, 'f1', new Set(['her'])), false, 'the owner typing into her: never');
  assert.deepEqual(readLaunched('{"id":"her","fp":"f1"}'), { id: 'her', fp: 'f1' });
  assert.equal(readLaunched('not json'), null);
  assert.equal(readLaunched('{"id":3}'), null);
});

test('her computer restarting into a release is waited for past the offline grace', () => {
  const s = { id: 'her', nodeId: 'n1', accountId: 'a1', role: 'supervisor', name: 'Lysica', state: 'idle', cwd: '/c', createdAt: '2026-12-14T00:00:00Z', updatedAt: '2026-12-14T00:00:00Z' } as SessionInfo;
  const now = Date.parse('2026-12-14T01:00:00Z');
  const input = (restarting?: Set<string>): KeepInput => ({
    sessions: [s], accounts: [{ id: 'a1', nodeId: 'n1', status: 'ready' } as AccountInfo, { id: 'a2', nodeId: 'n2', status: 'ready' } as AccountInfo],
    nodes: [{ id: 'n1', name: 'desk', online: false, roots: ['/c'], lastSeen: '2026-12-14T00:50:00Z' } as NodeInfo, { id: 'n2', name: 'laptop', online: true, roots: ['/l'], lastSeen: '2026-12-14T01:00:00Z' } as NodeInfo],
    asleep: false, reported: new Set(['n2']), booting: false, retired: new Set(), humanActive: new Set(), trusted: new Set(), now,
    strandedGraceMs: 120_000, current: { id: 'her', nodeId: 'n1' }, startedAt: 0, restarting,
  });
  assert.equal(planKeep(input()).do, 'spawn', 'offline ten minutes, not restarting: another computer takes her');
  const plan = planKeep(input(new Set(['n1'])));
  assert.deepEqual([plan.do, plan.do === 'wait' && plan.reason], ['wait', 'she is on desk, which is restarting into a new release']);
});
