// Which session is Lysica, what she is doing in words, whether words reach her, and what of her history a page shows and speaks (her.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo, DecisionCard, FleetEvent, NodeInfo, SessionInfo } from '@fleet/protocol';
import { askHistory, canWake, emptyLead, herSession, herStatus, HISTORY, historyView, keepCame, KEPT, lineOff, newestReply, overOlderLog, settleHistory, speechBaseline, speechStep, takesOrders, threadNote, type History, type Spoken } from './her.ts';
import { whenText } from '../kit/index.ts';
import { newPage } from '../page.testkit.ts';
import { commands } from '../commander.testkit.ts';

test('which session is Lysica: the newest live one on an online computer', () => {
  const sess = (id: string, nodeId: string, at: string, extra: Partial<SessionInfo> = {}) =>
    ({ id, nodeId, role: 'supervisor', name: 'Lysica', state: 'idle', createdAt: at, ...extra }) as SessionInfo;
  const nodes = [{ id: 'up', name: 'desk', online: true }, { id: 'down', name: 'laptop', online: false }] as NodeInfo[];
  const old = sess('a', 'up', '2026-12-01');
  const away = sess('b', 'down', '2026-12-02');
  assert.equal(herSession([old, away], nodes)?.id, 'a', 'the newer one is on an offline computer');
  assert.equal(herSession([away], nodes), null);
  assert.equal(herSession([old], nodes, [old.id]), null, 'a retired one is not her');
  assert.equal(herSession([sess('w', 'up', '2026-12-03', { role: 'worker' }), sess('x', 'up', '2026-12-04', { state: 'exited' })], nodes), null);
});

test('the line to her while it takes nothing says why, and leads to her terminal where that is where it is answered', () => {
  const spent = { sessionPct: 100, sessionResetsAt: new Date(Date.now() + 3_600_000).toISOString(), observedAt: '', source: 'statusline' as const };
  const off = (s: Partial<SessionInfo> | null, lost = false, account: Partial<AccountInfo> = {}) => {
    const x = lineOff(s && { nodeId: 'n', accountId: 'a', ...s } as SessionInfo, lost, { sessions: [], accounts: [{ id: 'a', nodeId: 'n', ...account } as AccountInfo] });
    return x && [x.why, x.terminal];
  };
  assert.deepEqual(([{ gate: 'other' }, { gate: 'login' }, { gate: 'onboarding' }, { gate: 'trust', otherFolder: true }, {}] as const).map((at) => off({ state: 'gate', ...at })),
    ['Waits at a question', 'Asks to log in,', 'Waits at a setup screen', 'Asks about another folder,', 'Waits at a question'].map((what) => [`${what} in her terminal`, true]));
  assert.deepEqual(off({ state: 'gate', gate: 'trust' }), ['Asks to enter her base camp', false], '«Let her in» stands beside it');
  assert.deepEqual(off({ state: 'awaiting-permission' }), ['Waiting for your permission', false]);
  assert.deepEqual(off({ state: 'awaiting-permission', pendingPermission: { tool: 'AskUserQuestion', summary: '?', at: '1' } }), ['Asks you to choose', false]);
  assert.deepEqual(['spawning', 'exited'].map((state) => off({ state: state as SessionInfo['state'] })), Array(2).fill(['Waking up', false]));
  const limitHit = { at: new Date(Date.now() - 60_000).toISOString(), message: 'Claude usage limit reached.' };
  assert.equal(off({ state: 'limited', limitHit }, false, { status: 'depleted', usage: spent })![1], false, 'nothing to do there until it is over');
  assert.deepEqual(off({ state: 'limited', limitHit: { ...limitHit, at: new Date(Date.now() - 7_200_000).toISOString() } }, false, { status: 'ready', usage: null }), ['May have usage again: tell her to go on in her terminal', true]);
  assert.deepEqual(off({ state: 'gate', gate: 'other' }, true), ['Out of reach', false], 'her terminal is out of reach too');
  assert.deepEqual([off({ state: 'idle' }), off({ state: 'busy' }), off(null), off(null, true)], [null, null, null, null], 'it takes words, or she is not there and what stands in her place says why');
});

test('her status line: what she does, or what the keeper does while she is not running', () => {
  const s = { state: 'idle' } as SessionInfo;
  const noon = { hour: 12, cards: [] };
  assert.deepEqual(herStatus(s, noon), { text: 'Ready for orders', tone: 'ok' });
  assert.equal(herStatus(s, { ...noon, hour: 23 }).text, 'Keeping watch under the moon');
  assert.equal(herStatus({ state: 'busy' } as SessionInfo, { ...noon, commanding: true }).text, 'Commanding the fleet');
  assert.deepEqual([{ gate: 'trust' }, { gate: 'trust', otherFolder: true }, { gate: 'other' }].map((at) => herStatus({ state: 'gate', ...at } as SessionInfo, noon)),
    ['Asks to enter her base camp', 'Asks about another folder, in her terminal', 'Waits at a question in her terminal'].map((text) => ({ text, tone: 'warn' })), 'F13: another folder is not her base camp');
  assert.deepEqual(herStatus(null, noon), { text: 'Waking up', tone: 'busy' });
  const waiting = { enabled: true, state: 'waiting' as const, reason: 'no computer is online', lastError: null, nextTryAt: null };
  assert.deepEqual(herStatus(null, { ...noon, keeper: waiting }), { text: "Can't wake yet: no computer is online", tone: 'warn' });
  assert.equal(herStatus(null, { ...noon, keeper: waiting, reasoned: true }).text, "Can't wake yet", 'her page says why under it');
  assert.equal(herStatus(null, { ...noon, keeper: { ...waiting, enabled: false, reason: null } }).tone, 'rest');
  assert.deepEqual(herStatus(null, { ...noon, keeper: { ...waiting, state: 'asleep' } }), { text: 'Asleep: you put her to sleep', tone: 'rest' });
  // Out of usage: until when, where Claude Code says it, with the zone that hour is in, and no promise of another account, which there may not be.
  const limited = (message: string) => herStatus({ state: 'limited', limitHit: { at: '', message } } as SessionInfo, noon).text;
  assert.deepEqual(["You've hit your limit · resets 3am (UTC)", "You've hit your weekly limit · resets Dec 16 at 10pm", 'Claude usage limit reached.'].map(limited), ['Out of usage · resets 3am (UTC)', 'Out of usage · resets Dec 16 at 10pm', 'Out of usage']);
  // Whether another account is free is said once the accounts are known; the hour is the owner's own where Fleet knows it.
  const back = new Date(Date.now() + 3_600_000).toISOString();
  const hit = { at: new Date(Date.now() - 7_200_000).toISOString(), message: "You've hit your limit · resets 3am (UTC)" };
  const sessions: SessionInfo[] = [];
  const at = (...accounts: Array<Partial<AccountInfo>>) => herStatus({ state: 'limited', nodeId: 'n', accountId: 'a', limitHit: hit } as SessionInfo, { ...noon, fleet: { sessions, accounts: accounts.map((a) => ({ nodeId: 'n', ...a }) as AccountInfo) } }).text;
  const spent = { id: 'a', status: 'depleted' as const, usage: { sessionPct: 100, sessionResetsAt: back, observedAt: '', source: 'statusline' as const } };
  assert.equal(at(spent), `Out of usage until ${whenText(back)}, no other account is free`);
  assert.equal(at({ ...spent, usage: null }, { id: 'b', status: 'depleted' }), 'Out of usage · resets 3am (UTC), no other account is free');
  assert.equal(at(spent, { id: 'b', status: 'ready' }), `Out of usage until ${whenText(back)}`, 'Fleet moves her: nothing is promised, and nothing denied');
  assert.equal(at(spent, { id: 'b', name: 'second', status: 'needs-login' }), `Out of usage until ${whenText(back)}, second is not logged in`);
  // Its computer calls it ready an hour after a limit whose end nobody told it: that it has usage again is said once that is known.
  const ready = (usage: AccountInfo['usage']) => at({ id: 'a', status: 'ready', usage });
  assert.equal(ready({ weekPct: 62, observedAt: hit.at, source: 'statusline' }), 'Out of usage · resets 3am (UTC), no other account is free');
  assert.equal(ready({ weekPct: 100, weekResetsText: 'Jan 6 at 10pm (UTC)', observedAt: new Date().toISOString(), source: 'probe' }), 'Out of usage · resets Jan 6 at 10pm (UTC), no other account is free');
  assert.equal(ready({ weekPct: 3, observedAt: new Date().toISOString(), source: 'probe' }), 'Has usage again: tell her to go on in her terminal');
  assert.equal(ready({ sessionPct: 2, sessionResetsAt: new Date(Date.now() + 4.9 * 3_600_000).toISOString(), weekPct: 60, observedAt: new Date().toISOString(), source: 'statusline' }), 'Has usage again: tell her to go on in her terminal', 'a worker of the same account went on');
  sessions.push({ id: 'w', accountId: 'a', limitHit: { at: new Date(Date.now() - 60_000).toISOString(), message: "You've hit your limit · resets 8am (UTC)" } } as SessionInfo);
  assert.equal(at({ ...spent, usage: null }), 'Out of usage · resets 8am (UTC), no other account is free', 'the worker used that up too: her own hour is over');
  sessions.length = 0;
  hit.message = 'Claude usage limit reached.';
  assert.equal(ready(null), 'May have usage again: tell her to go on in her terminal', 'nobody said when');
  for (const her of [s, null, { state: 'gate', gate: 'trust' } as SessionInfo]) assert.deepEqual(herStatus(her, { ...noon, keeper: waiting, lost: true }), { text: 'Out of reach', tone: 'rest' }, 'what was last known of her is old');
});

test('PLAN-ENDED: while her account is refused for its plan and no other can take her on, her line says why in place of «Ready for orders», at rest too; where another can, or did, it says nothing of it', () => {
  const message = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due";
  const refused = { id: 'a', nodeId: 'n', status: 'depleted', depletedUntil: null, depletedReason: message } as AccountInfo, other = (more: Partial<AccountInfo>) => ({ id: 'b', name: 'second', nodeId: 'n', status: 'ready', ...more }) as AccountInfo;
  const her = (state: SessionInfo['state'], accountId = 'a') => ({ id: 'her', state, nodeId: 'n', accountId, limitHit: state === 'limited' ? { at: '2026-01-01T00:00:00Z', message } : null }) as SessionInfo;
  const says = (s: SessionInfo, ...accounts: AccountInfo[]) => { const { text, tone } = herStatus(s, { hour: 12, cards: [], fleet: { sessions: [], accounts } }); return [text, tone]; };
  for (const state of ['limited', 'idle'] as const) {
    assert.deepEqual(says(her(state), refused), ['Plan ended or unpaid, no other account is free', 'warn'], state);
    assert.deepEqual(says(her(state), refused, other({ status: 'depleted' })), ['Plan ended or unpaid, no other account is free', 'warn'], state);
    assert.deepEqual(says(her(state), refused, other({ status: 'needs-login' })), ['Plan ended or unpaid, second is not logged in', 'warn'], state);
  }
  assert.deepEqual([says(her('idle'), refused, other({})), says(her('idle', 'b'), refused, other({})), says(her('busy'), refused)], [['Ready for orders', 'ok'], ['Ready for orders', 'ok'], ['Thinking', 'busy']]);
  assert.deepEqual([takesOrders(her('idle')), lineOff(her('limited'), false, { sessions: [], accounts: [refused] })], [true, { why: 'Plan ended or unpaid, no other account is free', terminal: false }], 'at rest she can be tried: a turn that goes through says that it is paid');
  assert.deepEqual([threadNote('loaded', true, 'limited', false, true)?.lead, threadNote('loaded', true, 'limited')?.lead], ['Her account\'s plan has ended or is unpaid.', 'Her account ran out of usage.']);
});

test('a try to wake her can help only with an account ready on a computer that is online', () => {
  const at = (nodeId: string, over: Partial<AccountInfo> = {}) => ({ id: `a-${nodeId}`, nodeId, status: 'ready', ...over }) as AccountInfo;
  const now = Date.parse('2026-01-01T00:00:00Z');
  const can = (...accounts: AccountInfo[]) => canWake([{ id: 'up', online: true }, { id: 'down', online: false }] as NodeInfo[], accounts, now);
  assert.deepEqual([can(), can(at('down')), can(at('up', { status: 'depleted' })), can(at('up', { status: 'needs-login' })), can(at('up', { depletedUntil: '2026-01-01T01:00:00Z' }))], Array(5).fill(false));
  assert.deepEqual([can(at('down'), at('up')), can(at('up', { depletedUntil: '2025-12-31T23:00:00Z' }))], [true, true]);
});

test('H-9 AC-4: a decision card she asked shows her waiting for the owner, after what stops her; an answer that has not reached her says why', () => {
  const card = (state: DecisionCard['state'], sessionId: string, over: Partial<DecisionCard> = {}) =>
    ({ id: `c-${sessionId}-${state}`, what: 'Release tonight?', state, createdAt: '2026-01-01T00:00:00Z', asker: { kind: 'session', name: 'Lysica', sessionId, nodeId: 'n' }, ...over }) as DecisionCard;
  const her = (state: SessionInfo['state'], extra: Partial<SessionInfo> = {}) => ({ id: 'l', state, ...extra }) as SessionInfo;
  const at = (s: SessionInfo, cards: DecisionCard[]) => herStatus(s, { hour: 12, cards });
  const asks = [card('open', 'l')];
  for (const state of ['idle', 'busy'] as const) assert.deepEqual(at(her(state), asks), { text: 'Asks you: Release tonight?', tone: 'warn' }, state);
  assert.deepEqual([at(her('awaiting-permission'), asks).text, at(her('spawning'), asks).text, at(her('exited'), asks).text], ['Waiting for your permission', 'Waking up', 'Waking up'], 'why she cannot take an order comes first');
  assert.deepEqual(at(her('idle'), [card('open', 'w')]), { text: 'Ready for orders', tone: 'ok' }, 'a worker\'s card is not hers');
  const waits = [card('answered', 'l', { told: 'waiting', untold: 'words stand in its prompt box' })];
  assert.deepEqual(at(her('idle'), waits), { text: 'Your answer waits: words stand in its prompt box', tone: 'ok' });
  assert.equal(at(her('busy'), waits).text, 'Thinking', 'she hears it once her turn ends');
  assert.equal(at(her('idle'), [card('answered', 'l', { told: 'told' })]).text, 'Ready for orders');
});

test('H-21 AC-4: of two questions of hers her line names the one that ends first; on her page the one that stands there', () => {
  const card = (what: string, until: string, createdAt: string) => ({ id: what, what, until, createdAt, state: 'open', asker: { kind: 'session', name: 'Lysica', sessionId: 'l', nodeId: 'n' } }) as DecisionCard;
  const cards = [card('The oven?', '2026-01-08T00:00:00Z', '2026-01-01T00:00:00Z'), card('The table?', '2026-01-02T00:00:00Z', '2026-01-01T09:00:00Z')];
  const says = (asks?: string | null) => herStatus({ id: 'l', state: 'idle' } as SessionInfo, { hour: 12, cards, asks }).text;
  assert.deepEqual([says(), says(null), says('The oven?')], ['Asks you: The table?', 'Asks you: The table?', 'Asks you: The oven?']);
});

test('she takes an order only where words reach her: typed into a question they would answer it', () => {
  const takes = (state: SessionInfo['state']) => takesOrders({ state } as SessionInfo);
  assert.deepEqual([takes('idle'), takes('busy')], [true, true]);
  assert.deepEqual([takes('gate'), takes('awaiting-permission'), takes('limited'), takes('spawning'), takes('exited')], [false, false, false, false, false]);
});

test('her newest answer: the hub remembers the one a busy fleet pushed out of the page, and a newer one on the page wins', () => {
  const reply = (id: number) => ({ id, at: '', text: `answer ${id}` });
  const status = (lastReply: ReturnType<typeof reply> | null | undefined, id = 'l') => ({ session: { id } as SessionInfo, lastReply });
  assert.equal(newestReply(null, status(reply(40)), 'l')?.id, 40);
  assert.equal(newestReply(reply(41), status(reply(40)), 'l')?.id, 41);
  assert.equal(newestReply(reply(39), status(reply(40)), 'l')?.id, 40);
  assert.equal(newestReply(null, status(reply(40), 'before'), 'l'), null, 'not an answer of a session she left');
  for (const none of [null, undefined]) assert.equal(newestReply(reply(7), status(none), 'l')?.id, 7);
  assert.equal(newestReply(null, null, 'l'), null);
});

test('an empty conversation says what she is doing: listening only when she is', () => {
  const leads: Record<SessionInfo['state'], string> = {
    idle: 'She is listening.', busy: 'She is thinking.', gate: 'She is waiting for you.',
    'awaiting-permission': 'She is waiting for your answer.', limited: 'Her account ran out of usage.',
    spawning: 'She is waking.', exited: 'She is waking.',
  };
  for (const [state, lead] of Object.entries(leads)) {
    const e = emptyLead(state as SessionInfo['state']);
    assert.equal(e.lead, lead, state);
    // Says no direction: what it refers to sits above it for one state and below for another.
    assert.doesNotMatch(e.rest, /\b(above|below)\b/, state);
    // As her status line has it: she waits for a word of the owner's.
    assert.equal(/go on in her terminal/.test(e.rest), state === 'limited', state);
  }
});

test('an empty thread is called empty only once her history has loaded; loading and failure say so', () => {
  assert.equal(threadNote('loading', true, 'idle')?.lead, 'Loading her conversation…');
  assert.equal(threadNote('failed', true, 'idle')?.retry, true);
  assert.equal(threadNote('failed', false, 'idle')?.lead, 'Her earlier conversation did not load.', 'said even above words that came since');
  assert.deepEqual([false, true].map((lost) => threadNote('failed', false, 'idle', lost)?.rest), ['She still hears you.', ''], 'not while the hub is out of reach');
  assert.deepEqual(threadNote('loaded', true, 'idle'), { ...emptyLead('idle'), tip: true, retry: false });
  assert.equal(threadNote('loaded', true, 'gate')?.tip, false, 'no "try asking" while she is held');
  for (const h of ['loading', 'loaded'] as const) assert.equal(threadNote(h, false, 'idle'), null, 'a thread with words shows no note');
});

test('her history is shown only for the session and load it was made for; a stale result lands nowhere', () => {
  const ev = { id: 1, kind: 'hook.Stop', data: {}, at: '2026-12-14T00:00:00Z', sessionId: 'a' } as FleetEvent;
  const loadingB: History = { sid: 'b', gen: 0, load: 'loading', events: [], came: [], gap: 0 };
  // A's slow answer arrives after she moved to b: ignored. So is an earlier load's answer after a "Try again".
  assert.equal(settleHistory(loadingB, 'a', 0, { events: [ev] }), loadingB);
  assert.equal(settleHistory({ ...loadingB, gen: 1 }, 'b', 0, { events: [ev] })?.gen, 1);
  assert.deepEqual(settleHistory(loadingB, 'b', 0, { events: [ev] }), { sid: 'b', gen: 0, load: 'loaded', events: [ev], came: [], gap: null });
  assert.deepEqual(settleHistory(loadingB, 'b', 0, { failed: true }), { ...loadingB, load: 'failed' });
  // A's loaded history is never shown for b, not even for the render before b's request starts.
  const loadedA: History = { sid: 'a', gen: 0, load: 'loaded', events: [ev], came: [], gap: null };
  assert.deepEqual(historyView(loadedA, 'b'), { load: 'loading', events: [], came: [], whole: false, key: null });
  assert.deepEqual(historyView(loadedA, 'a'), { load: 'loaded', events: [ev], came: [], whole: true, key: 'a:0' });
  // Asked for again within the same load (the hub is back), it is shown as it was, but may miss what came between: not whole until the hub answers.
  assert.deepEqual([historyView(askHistory(loadedA, 'a', 0), 'a').load, historyView(askHistory(loadedA, 'a', 0), 'a').whole], ['loaded', false]);
  assert.equal(historyView(settleHistory(askHistory(loadedA, 'a', 0), 'a', 0, { events: [ev] }), 'a').whole, true);
  assert.deepEqual(askHistory(loadedA, 'b', 1), { sid: 'b', gen: 1, load: 'loading', events: [], came: [], gap: 0 }, 'nor kept for b');
});

test('asked for again, her history joins what the page had, or takes its place where what came between the two may be missing; it keeps only so many of her newest', () => {
  const evs = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k) => ({ id: from + k, kind: 'hook.Stop', data: {}, at: '', sessionId: 'a' }) as FleetEvent);
  const has = (h: History | null) => [...h!.events, ...h!.came].map((e) => e.id).sort((a, b) => a - b);
  const span = (h: History | null) => { const all = has(h); return [all[0], all.at(-1), all.length]; };
  const had = keepCame(settleHistory(askHistory(null, 'a', 1), 'a', 1, { events: evs(1, 5) }), 'a', evs(6, 10));
  assert.equal(keepCame(had, 'a', evs(6, 10)), had, 'nothing new changes nothing');
  // The hub was away: 11 to 19 came meanwhile, and it greets with what is after them.
  const again = keepCame(askHistory(had, 'a', 1), 'a', evs(20, 21));
  assert.deepEqual([again?.load, again?.gap, has(again)], ['loaded', 10, [...evs(1, 10), ...evs(20, 21)].map((e) => e.id)]);
  assert.deepEqual(span(settleHistory(again, 'a', 1, { events: evs(1, 21) })), [1, 21, 21]);
  assert.deepEqual(span(settleHistory(again, 'a', 1, { events: evs(10, 9 + HISTORY) })), [1, 9 + HISTORY, 9 + HISTORY], 'the answer reaches back to what it had');
  assert.deepEqual(span(settleHistory(again, 'a', 1, { events: evs(12, 11 + HISTORY) })), [12, 11 + HISTORY, HISTORY], 'it does not: 11 would be missing, and nobody told');
  // It was away again before it had answered: what may be missing begins where it first did.
  assert.equal(askHistory(again, 'a', 1).gap, 10);
  assert.deepEqual(span(settleHistory(askHistory(again, 'a', 1), 'a', 1, { events: evs(15, 14 + HISTORY) })), [15, 14 + HISTORY, HISTORY]);
  const long = keepCame(had, 'a', evs(11, KEPT + 7));
  assert.deepEqual([span(long), span(settleHistory(long, 'a', 1, { events: evs(KEPT, KEPT + 20) }))], [[8, KEPT + 7, KEPT], [21, KEPT + 20, KEPT]]);
});

test('an answer from an older log than the page has seen (a backup restored) takes the place of all of it: another event under one of its numbers says so, or an end before what it had', () => {
  const evs = (day: string, ...ids: number[]) => ids.map((id) => ({ id, kind: 'hook.Stop', data: {}, at: day, sessionId: 'a' }) as FleetEvent);
  const had = keepCame(settleHistory(askHistory(null, 'a', 1), 'a', 1, { events: evs('mon', 1, 5) }), 'a', evs('mon', 22, 23)), asked = askHistory(had, 'a', 1);
  const ids = (events: FleetEvent[]) => { const h = settleHistory(asked, 'a', 1, { events })!; return [...h.events, ...h.came].map((e) => `${e.at} ${e.id}`); };
  assert.deepEqual(ids(evs('mon', 1, 5)), ['mon 1', 'mon 5'], 'it ends before 23');
  assert.deepEqual(ids([...evs('mon', 1, 5), ...evs('tue', 22, 24)]), ['mon 1', 'mon 5', 'tue 22', 'tue 24'], 'its 22 is another one');
  assert.deepEqual(ids([...evs('mon', 1, 5), ...evs('tue', 24)]), ['mon 1', 'mon 5', 'tue 24'], 'it goes on past 22 and 23, which are not hers there');
  // The same log: what an answer does not reach back to stays, and so does all of it where the hub has none of hers any more.
  assert.deepEqual(ids(evs('mon', 5, 22, 23, 30)), ['mon 5', 'mon 22', 'mon 23', 'mon 30', 'mon 1']);
  assert.deepEqual(ids([]), ['mon 1', 'mon 5', 'mon 22', 'mon 23']);
});

test('the hub greets with an older log than the page had: what is not in it goes at once, her answers it greets with were there before, and no gap is left unsaid where she did more since than the page asks for', () => {
  const evs = (day: string, sessionId: string, ...ids: number[]) => ids.map((id) => ({ id, kind: 'hook.Stop', data: { lastMessage: 'x' }, at: day, sessionId }) as FleetEvent);
  const had = keepCame(settleHistory(askHistory(null, 'a', 1), 'a', 1, { events: evs('mon', 'a', 1, 5) }), 'a', evs('mon', 'a', 18, 22, 23));
  const now = overOlderLog(askHistory(had, 'a', 1), { times: 4, to: 20, at: 7 }, [...evs('mon', 'w', 19, 20), ...evs('tue', 'w', 21), ...evs('tue', 'a', 22)]);
  assert.deepEqual([now.events.map((e) => `${e.at} ${e.id}`), now.came, now.gap, now.load], [['mon 1', 'mon 5', 'mon 18', 'tue 22'], [], 20, 'loaded']);
  assert.deepEqual([historyView(now, 'a').key, now.back], ['a:1:1', { times: 1, to: 20, at: 7 }], 'her voice begins anew, after the 22 of today');
  const since = settleHistory(now, 'a', 1, { events: evs('tue', 'a', ...Array.from({ length: HISTORY }, (_, k) => 30 + k)) })!;
  assert.deepEqual([since.events.length, since.came], [HISTORY, []]);
  const quiet = overOlderLog({ ...now, gap: null }, { times: 5, to: 5, at: 8 }, []);
  assert.deepEqual([quiet.gap, quiet.events.map((e) => e.id)], [null, [1, 5]], 'nothing was asked for, so nothing would bring back what this log still has: it stays');
});

test('no history yet is the same empty list every time (a view built on it does not change each render)', () => {
  assert.equal(historyView(null, 'a').events, historyView(null, 'b').events);
  assert.equal(historyView({ sid: 'x', gen: 0, load: 'loaded', events: [], came: [], gap: null }, 'a').events, historyView(null, 'a').events);
});

test('her voice starts after her loaded history: an old reply is never spoken again', () => {
  assert.equal(speechBaseline('loading', 5, 9), null, 'not before it settles');
  // Failed, then "Try again" loads: the loaded history's last reply (an hour old, 40) is the start, not the page's 0.
  assert.equal(speechBaseline('failed', 0, 0), 0);
  assert.equal(speechBaseline('loaded', 40, 0), 40);
});

test('"Try again" never reads out an old reply: her voice starts from the load that is shown, render by render', () => {
  // The renders of the page, in order, as React gives them: [what historyView shows, the page's last reply id].
  const renders: { key: string | null; load: History['load']; historyLast: number; lastId: number }[] = [
    { key: 'l:0', load: 'failed', historyLast: 0, lastId: 0 },   // her history failed; her last reply (40) is not on the page
    { key: 'l:0', load: 'failed', historyLast: 0, lastId: 0 },   // the "Try again" render: retry went up, the failed load still shown
    { key: 'l:1', load: 'loading', historyLast: 0, lastId: 0 },  // the new load starts
    { key: 'l:1', load: 'loaded', historyLast: 40, lastId: 40 }, // it arrives with last night's reply, 40
    { key: 'l:1', load: 'loaded', historyLast: 40, lastId: 41 }, // then she really replies
  ];
  let spoken: Spoken | null = null;
  const said: number[] = [];
  for (const r of renders) {
    const step = speechStep(spoken, r.key, speechBaseline(r.load, r.historyLast, r.lastId), r.lastId);
    spoken = step.next;
    if (step.speak) said.push(r.lastId);
  }
  assert.deepEqual(said, [41], 'only the new reply, never last night\'s');
  // Nothing before her history settles; a reply on a failed load's page is spoken once it is new.
  assert.deepEqual(speechStep(null, null, null, 9), { next: null, speak: false });
  assert.deepEqual(speechStep({ key: 'l:0', id: 5 }, 'l:0', 5, 6), { next: { key: 'l:0', id: 6 }, speak: true });
});

test('her computer drops off and she comes back: a reply from the gap is not read out, the next one is', () => {
  const renders: { key: string | null; load: History['load']; historyLast: number; lastId: number }[] = [
    { key: 'a:1', load: 'loaded', historyLast: 40, lastId: 40 },
    { key: null, load: 'loading', historyLast: 0, lastId: 41 },   // her session gone from the page; she replied meanwhile
    { key: 'a:2', load: 'loading', historyLast: 0, lastId: 41 },  // back: a new load (a new number, not the retry count)
    { key: 'a:2', load: 'loaded', historyLast: 41, lastId: 41 },
    { key: 'a:2', load: 'loaded', historyLast: 41, lastId: 42 },
  ];
  let spoken: Spoken | null = null;
  const said: number[] = [];
  for (const r of renders) {
    const step = speechStep(spoken, r.key, speechBaseline(r.load, r.historyLast, r.lastId), r.lastId);
    spoken = step.next;
    if (step.speak) said.push(r.lastId);
  }
  assert.deepEqual(said, [42]);
});

test('V-10 AC-1 (the page): why her answer waits is said in the name she goes by', async () => {
  newPage();
  await commands('aurora');
  try {
    const card = { id: 'c', what: 'Release tonight?', state: 'answered', told: 'waiting', untold: 'Lysica is not running', createdAt: '2026-01-01T00:00:00Z', asker: { kind: 'session', name: 'Lysica', sessionId: 'l', nodeId: 'n' } } as unknown as DecisionCard;
    assert.equal(herStatus({ id: 'l', state: 'idle' } as SessionInfo, { hour: 12, cards: [card] }).text, 'Your answer waits: Aurora is not running');
  } finally { await commands('lysica'); }
});
