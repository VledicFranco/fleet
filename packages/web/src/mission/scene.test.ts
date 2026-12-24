// What is on the canvas, from the hub's state: which zone, which card, in which state. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo, DecisionCard, HubInfo, NodeInfo, PluginState, SessionInfo, TaskInfo } from '@fleet/protocol';
import { answerWaits, askedBy, attention } from '../kit/index.ts';
import { decisions } from '../decisions/index.ts';
import { countTones, liveOf, sceneOf, tiesOf, type SceneIn } from './scene.ts';

const node = (name: string, online = true) => ({ id: name, name, online, release: 'r1' }) as unknown as NodeInfo;
const session = (name: string, nodeId: string, state: SessionInfo['state'] = 'idle', createdAt = '2026-01-01T00:00:00Z') => ({ id: name, name, nodeId, accountId: 'acc', role: 'worker', state, cwd: '/w', createdAt, updatedAt: createdAt }) as unknown as SessionInfo;
const task = (id: number, status: TaskInfo['status'], sessionId: string | null, nodeId = 'a') => ({ id, objective: `task ${id}`, status, sessionId, nodeId, cwd: '/w' }) as unknown as TaskInfo;
const account = (id: string, status: AccountInfo['status'] = 'ready') => ({ id, name: id, nodeId: 'a', status }) as unknown as AccountInfo;
const plugin = (id: string, place: 'life' | 'board', cards: object[], health = 'ok'): PluginState => ({
  id, info: { title: id, icon: 'chat', summary: '', multiple: true, place, fields: [], oauth: false, tools: [] },
  instances: [{ id: 'c1', title: 'Work', enabled: true, words: 'kept', health, detail: null, at: null, nextAt: null, config: {}, secrets: [] }], cards,
}) as unknown as PluginState;
const hub = (more: object = {}) => ({ release: 'r1', releasing: false, rollout: null, ...more }) as unknown as HubInfo;
const scene = (o: Partial<SceneIn>) => sceneOf({ nodes: [], accounts: [], hub: null, plugins: [], tasks: [], work: [], her: null, logins: [], suggestions: new Map(), ...o });
const shape = (zones: ReturnType<typeof sceneOf>) => zones.map((z) => [z.kind, z.side, z.tone, z.cards.map((c) => c.id)]);

test('a computer is a zone with its sessions, oldest first, and each session carries its task', () => {
  const zones = scene({ nodes: [node('b'), node('a')], work: [session('new', 'a', 'busy', '2026-01-02T00:00:00Z'), session('old', 'a')], tasks: [task(1, 'working', 'old'), task(2, 'queued', null)] });
  assert.deepEqual(shape(zones), [
    ['computer', 'east', 'working', ['s:old', 's:new', 't:2']],
    ['computer', 'east', 'quiet', ['invite:session:b']],
    ['machine', 'south', 'quiet', ['invite:account:']],
  ]);
  const old = zones[0].cards[0];
  assert.equal(old.kind === 'session' && old.task?.id, 1, 'a task with a live worker is on the worker\'s card, not beside it');
});

test('a computer that is away says nothing true about what runs on it; a task that waits for the owner is still the hub\'s to end', () => {
  const o = { nodes: [node('a', false)], work: [session('ask', 'a', 'awaiting-permission')] };
  const [zone] = scene({ ...o, tasks: [task(1, 'working', null)] });
  assert.equal(zone.tone, 'unknown');
  assert.deepEqual(zone.cards.map((c) => c.tone), ['unknown', 'unknown']);
  const [asks] = scene({ ...o, tasks: [task(1, 'suspended', null)] });
  assert.deepEqual([asks.tone, ...asks.cards.map((c) => c.tone)], ['needs-you', 'unknown', 'needs-you']);
});

test('O-12 AC-2: a computer that starts no new worker needs the owner, from every distance, and none of its cards does; one that is away says nothing of it', () => {
  const o = { work: [session('one', 'a', 'busy')], full: new Set(['a']) };
  const [zone] = scene({ ...o, nodes: [node('a')] });
  assert.deepEqual([zone.full, zone.tone, zone.cards.map((c) => c.tone)], [true, 'needs-you', ['working']]);
  const [away] = scene({ ...o, nodes: [node('a', false)] });
  assert.deepEqual([away.full, away.tone], [undefined, 'unknown']);
  const [other] = scene({ ...o, nodes: [node('a')], full: new Set<string>() });
  assert.deepEqual([other.full, other.tone], [undefined, 'working']);
});

test('a task whose worker is gone stands by itself', () => {
  const [zone] = scene({ nodes: [node('a')], tasks: [task(1, 'verifying', 'ended')] });
  assert.deepEqual(zone.cards.map((c) => c.id), ['t:1']);
});

test('the owner\'s life is the plugins\' cards, with a card of its own for an account that cannot show one', () => {
  const card = { id: 'waiting', instance: 'c1', title: 'Work', tone: 'needs-you', size: 'm', blocks: [], at: null };
  assert.deepEqual(shape(scene({ nodes: [node('a')], plugins: [plugin('slack', 'life', [card]), plugin('board', 'board', [])] })).slice(1, -1), [['life', 'west', 'needs-you', ['p:slack:c1:waiting']]], 'an empty board is not drawn');
  const [, life] = scene({ nodes: [node('a')], plugins: [plugin('slack', 'life', [], 'auth')] });
  assert.deepEqual(life.cards.map((c) => [c.id, c.tone]), [['x:c1', 'needs-you']]);
  const [board] = scene({ nodes: [node('a')], plugins: [plugin('board', 'board', [{ ...card, instance: undefined }])] });
  assert.deepEqual([board.kind, board.side], ['board', 'north']);
});

test('nothing connected yet: the canvas offers it, and an offer is never counted as a state', () => {
  const zones = scene({ plugins: [plugin('slack', 'life', []), plugin('board', 'board', [])].map((p) => ({ ...p, instances: [] })), hub: hub() });
  assert.deepEqual(shape(zones), [
    ['computer', 'east', 'quiet', ['invite:computer:']],
    ['life', 'west', 'quiet', ['invite:plugins:']],
    ['machine', 'south', 'quiet', ['release']],
  ]);
  assert.deepEqual(countTones(zones), { 'needs-you': 0, broken: 0, working: 0, done: 0, quiet: 1, unknown: 0 });
  const rows = (n: number) => scene({ plugins: Array.from({ length: n }, (_, i) => ({ ...plugin(`p${i}`, 'life', []), instances: [] })) }).find((z) => z.kind === 'life')!.cards[0].rows;
  assert.deepEqual([1, 4, 5, 6, 7].map(rows), [2, 2, 3, 3, 4], 'two plugins a row: a new one has room');
});

test('the machine: accounts by name with what runs on them, and what Fleet itself is doing', () => {
  const zones = scene({ nodes: [node('a'), { ...node('b'), release: 'r0' } as NodeInfo], accounts: [account('z'), account('acc'), account('out', 'needs-login')], work: [session('one', 'a')], her: session('lysica', 'a'), hub: hub({ releasing: true }) });
  const machine = zones.at(-1)!;
  assert.deepEqual(machine.cards.map((c) => [c.id, c.tone]), [['a:acc', 'quiet'], ['a:out', 'needs-you'], ['a:z', 'quiet'], ['release', 'working']]);
  const [acc, , , release] = machine.cards;
  assert.equal(acc.kind === 'account' && acc.running, 2, 'Lysica runs on an account too');
  assert.equal(release.kind === 'release' && release.behind, 1);
  const [only] = scene({ nodes: [node('a'), { ...node('desk'), release: null, keeper: false } as NodeInfo], hub: hub() }).at(-1)!.cards.filter((c) => c.kind === 'release');
  assert.deepEqual(only.kind === 'release' && [only.behind, only.own], [0, 1], 'one that its owner updates by hand is behind no release, and is counted apart');
  const [source] = scene({ nodes: [{ ...node('desk'), release: null, keeper: false } as NodeInfo], hub: hub({ release: null }) }).at(-1)!.cards.filter((c) => c.kind === 'release');
  assert.equal(source.kind === 'release' && source.own, 0, 'where Fleet itself runs from a folder there is no release to be left out of');
});

test('H-14 AC-1: every session on the map, and Lysica, is tied to the card of the account it runs on: as many as that card says run on it', () => {
  const on = (s: SessionInfo, accountId: string) => ({ ...s, accountId });
  const her = on(session('lysica', 'a'), 'acc');
  const zones = scene({ nodes: [node('a'), node('b')], accounts: [account('acc'), account('z')], her, work: [on(session('one', 'a'), 'acc'), on(session('two', 'b'), 'z'), on(session('three', 'b'), 'gone')] });
  const ties = tiesOf(zones, her, []);
  assert.deepEqual(ties, [{ from: 's:one', to: 'a:acc', how: 'now' }, { from: 's:two', to: 'a:z', how: 'now' }, { from: 'lysica', to: 'a:acc', how: 'now' }], 'none to an account without a card');
  for (const c of zones.at(-1)!.cards) if (c.kind === 'account') assert.equal(ties.filter((t) => t.to === c.id).length, c.running, c.id);
});

test('H-14 AC-2: a session that moved is tied to both accounts while that shows, to the new one as moved and to the old one as left; the others as ever', () => {
  const work = [{ ...session('one', 'a'), accountId: 'z' }, session('two', 'a')], her = { ...session('lysica', 'a'), accountId: 'z' };
  const at = (accounts: AccountInfo[]) => tiesOf(scene({ nodes: [node('a')], accounts, work, her }), her, [{ session: 'one', from: 'acc', to: 'z' }, { session: 'lysica', from: 'acc', to: 'z' }]).map((t) => `${t.from} ${t.how} ${t.to}`);
  assert.deepEqual(at([account('acc'), account('z')]), ['s:one left a:acc', 's:one moved a:z', 's:two now a:acc', 'lysica left a:acc', 'lysica moved a:z']);
  assert.deepEqual(at([account('z')]), ['s:one moved a:z', 'lysica moved a:z'], 'the old one was removed since');
});

test('Lysica moved to another computer: what she asks now waits for the owner, though her old session is still listed first', () => {
  const hers = (name: string, nodeId: string, more: object, createdAt: string) => ({ ...session(name, nodeId, 'idle', createdAt), name: 'Lysica', role: 'supervisor', ...more }) as SessionInfo;
  const asks = { state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: 'git push' } };
  const old = hers('old', 'laptop', asks, '2026-01-01T00:00:00Z'), now = hers('now', 'desk', asks, '2026-01-02T00:00:00Z');
  const ask = (laptop: boolean, sessions = [old, now]) => {
    const nodes = [node('laptop', laptop), node('desk')], live = liveOf(sessions, nodes);
    return [live.her?.id, live.work.length, decisions({ online: new Set(nodes.filter((n) => n.online).map((n) => n.id)), sessions: [...live.hers, ...live.work], everyone: sessions, suggestions: new Map(), tasks: [] }).map((d) => d.sessionId)];
  };
  assert.deepEqual(ask(false), ['now', 0, ['now']], 'the laptop is closed');
  assert.deepEqual(ask(true), ['now', 0, ['old', 'now']], 'an older one that can be answered asks too');
  assert.equal(liveOf([old, now], [node('laptop'), node('desk')], ['now']).her?.id, 'old', 'one that was retired is not her');
});

test('on a phone every card is one row, so more of them fit', () => {
  const card = { id: 'day', title: 'Day', tone: 'quiet', size: 'l', blocks: [], at: null };
  const rows = (compact: boolean) => scene({ nodes: [node('a')], plugins: [plugin('calendar', 'life', [card])], compact })[1].cards[0].rows;
  assert.deepEqual([rows(false), rows(true)], [3, 1]);
});

test('H-9 AC-4: a session that asked the owner by a decision card waits on the map while the card is open, and says so; not once it is answered', () => {
  const card = (id: string, sessionId: string, state: DecisionCard['state'], over: Partial<DecisionCard> = {}) => ({
    id, what: `Question ${id}?`, state, createdAt: `2026-01-01T00:00:0${id.length}Z`, asker: { kind: 'session', name: sessionId, sessionId, nodeId: 'a' }, ...over,
  }) as unknown as DecisionCard;
  const cards = [card('c22', 'asks', 'open'), card('c1', 'asks', 'open'), card('c333', 'told', 'answered', { told: 'waiting', untold: 'words stand in its prompt box' }), card('c4444', 'done', 'answered', { told: 'told' })];
  assert.deepEqual([...askedBy(cards)], [['asks', 'Question c1?']], 'its oldest open one');
  assert.deepEqual([...answerWaits(cards)], [['told', 'words stand in its prompt box']]);
  const o = { nodes: [node('a')], work: [session('asks', 'a'), session('told', 'a'), session('done', 'a')] };
  const [zone] = scene({ ...o, asks: askedBy(cards), answerWaits: answerWaits(cards) });
  assert.deepEqual([zone.tone, ...zone.cards.map((c) => c.tone)], ['needs-you', 'needs-you', 'quiet', 'quiet']);
  const [asks, told] = ['s:asks', 's:told'].map((id) => zone.cards.find((c) => c.id === id)!);
  assert.equal(asks.kind === 'session' && attention(asks.session, 0, true, asks.asks)?.text, 'Asks you: Question c1?');
  assert.equal(told.kind === 'session' && told.answerWaits, 'words stand in its prompt box', 'the card says what the answer waits for');
  const [after] = scene({ ...o, asks: askedBy(cards.map((c) => ({ ...c, state: 'answered' as const }))) });
  assert.deepEqual(after.cards.map((c) => c.tone), ['quiet', 'quiet', 'quiet'], 'answered: it waits for the owner no more');
  const [away] = scene({ ...o, nodes: [node('a', false)], asks: askedBy(cards) });
  assert.equal(away.cards[0].tone, 'unknown', 'a computer that is away says nothing true');
});
