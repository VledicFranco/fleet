// That work ended, solved or not, is on the map until the owner has seen it (A-25 AC-5): as what its card says and in which shape, as a failure that asks nothing of them, and
// for how long. Its row of the list: list/ListView.test.ts. When they have seen it: lysica/over.test.ts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { NodeInfo, SessionInfo, TaskInfo } from '@fleet/protocol';
import { calls, draw, hub, hubSocket, newPage, refusal, seen as looked, answered, wait, withoutStylesheets, type Drawn } from '../page.testkit.ts';
import { wsManager } from '../data/index.ts';
import { decisions } from '../decisions/index.ts';
import { ToneIcon } from '../kit/index.ts';
import { cardUnsolved, countTones, sceneOf, toneInZone, type Card } from './scene.ts';
import { useTasksDrawn } from './ended.ts';

withoutStylesheets();
const { CardView } = await import('./cards.tsx');
beforeEach(() => { wsManager.stop(); newPage(); });

const task = (id: number, status: TaskInfo['status'], more: object = {}) => ({ id, objective: `Task ${id}`, status, reason: status === 'residual' ? 'check_failed' : null, done: { kind: 'file', path: 'out.md' }, sessionId: null, nodeId: 'n', cwd: '/w/shop', attempts: 2, maxAttempts: 2,
  deadlineAt: '1970-01-01T09:00:00Z', updatedAt: '1970-01-01T00:00:00Z', finishedAt: '1970-01-01T00:00:00Z', ...more }) as unknown as TaskInfo;
const zonesOf = (tasks: TaskInfo[]) => sceneOf({ nodes: [{ id: 'n', name: 'desk', online: true }] as unknown as NodeInfo[], accounts: [], hub: null, plugins: [], tasks, work: [], her: null, logins: [], suggestions: new Map() });
/** The lines of the shape: what is left of it in grey. */
const drawnAs = async (props: Parameters<typeof ToneIcon>[0]) => { const p = await draw(createElement('i', { 'data-testid': 'shape' }, createElement(ToneIcon, props))); const all: string[] = []; const walk = (n: { attributes: Record<string, string>; childNodes: never[] }) => { if (n.attributes.d) all.push(n.attributes.d); n.childNodes.forEach(walk); }; walk(p.node('shape') as never); const says = p.text('shape'); await p.close(); return { all: all.join(' '), says }; };

test('A-25 AC-5: a task that ended keeps a card with its objective, solved and not solved in two shapes, neither of them one that asks for the owner', async () => {
  const [solved, not, broken] = [await drawnAs({ tone: 'done' }), await drawnAs({ tone: 'done', unsolved: true }), await drawnAs({ tone: 'broken' })];
  assert.equal(new Set([solved.all, not.all, broken.all]).size, 3, 'each its own shape, with no word of a colour');
  assert.deepEqual([solved.says, not.says], ['done', 'not solved']);
  const says = async (t: TaskInfo) => { const p = await draw(createElement(CardView, { card: { id: `t:${t.id}`, kind: 'task', rows: 1, task: t, domain: null, tone: 'done' } satisfies Card })); const r = [p.text('task-card')!, p.props('task-card')['data-status'], p.props('task-card')['data-tone'], p.with('task-card', 'data-unsolved')]; await p.close(); return r; };
  const [a, b] = [await says(task(4, 'solved')), await says(task(5, 'residual'))], goesOn = await says(task(6, 'working'));
  assert.match(String(a[0]), /^Task 4solvedTask 4/, 'from mid-way, where a phone\'s map is read');
  assert.match(String(b[0]), /^Task 5ended unsolvedTask 5/);
  assert.match(String(goesOn[0]), /^Task 6Task 6/, 'one that goes on is only named there');
  assert.match(String(a[0]), /Task 4.*solved just now, try 2\/2.*\/w\/shop/);
  assert.match(String(b[0]), /Task 5.*not solved.*ended unsolved just now, try 2\/2the check kept failing/);
  assert.doesNotMatch(`${a[0]}${b[0]}`, /due/, 'nothing is due any more');
  assert.deepEqual([a.slice(1), b.slice(1)], [['solved', 'done', 0], ['residual', 'done', 2]], 'from near and from mid-way');
});

test('A-25 AC-5: while its worker still runs, that is on the worker\'s card: the same two shapes in the place of the check of a task that goes on', async () => {
  const session = { id: 's1', name: 'shop', nodeId: 'n', role: 'worker', state: 'idle', cwd: '/w/shop', createdAt: '1970-01-01T00:00:00Z' } as unknown as SessionInfo;
  const says = async (t: TaskInfo) => { const p = await draw(createElement(CardView, { card: { id: 's:s1', kind: 'session', rows: 1, session, task: t, tone: 'quiet', account: 'main', suggestions: 0, domain: null, asks: null, answerWaits: null } satisfies Card })); const r = p.text('card-task'); await p.close(); return r; };
  assert.deepEqual([await says(task(1, 'working')), await says(task(2, 'solved')), await says(task(3, 'residual'))], ['Task 1', 'solved: Task 2', 'ended unsolved: Task 3']);
});

test('A-25 AC-5: from mid-way, too, the worker\'s card says what its task was for and how it ended, in the place of its account; and it is said to who does not see it', async () => {
  const session = { id: 's1', name: 'shop', nodeId: 'n', role: 'worker', state: 'idle', cwd: '/w/shop', createdAt: '1970-01-01T00:00:00Z' } as unknown as SessionInfo;
  const card = (t: TaskInfo | null) => createElement(CardView, { card: { id: 's:s1', kind: 'session', rows: 1, session, task: t, tone: 'quiet', account: 'main', suggestions: 0, domain: null, asks: null, answerWaits: null } satisfies Card });
  type N = { attributes: Record<string, string>; textContent: string; all(): N[] };
  const seen = async (t: TaskInfo | null) => {
    const p = await draw(card(t)), mid = (p.node('session-card-shop') as N).all().find((n) => n.attributes.class === 'mc-mid')!, r = [mid.textContent, mid.all().filter((n) => 'data-unsolved' in n.attributes).length, p.props('card-open')['aria-label']];
    await p.close();
    return r;
  };
  assert.deepEqual([await seen(null), await seen(task(1, 'working')), await seen(task(2, 'solved')), await seen(task(3, 'residual'))], [
    ['shopmain', 0, 'shop: idle. Open'], ['shopmain', 0, 'shop: idle. Open'], ['shopTask 2', 0, 'shop: idle, solved: Task 2. Open'], ['shopTask 3', 1, 'shop: idle, ended unsolved: Task 3. Open']]);
});

test('A-25 AC-5: a zone says the end of a task whose worker still runs as it says any other, and has what ended first among its cards', () => {
  const at = (id: string, state = 'idle') => ({ id, name: id, nodeId: 'n', accountId: 'a', role: 'worker', state, cwd: '/w', createdAt: `1970-01-01T00:00:0${id.length}Z` }) as unknown as SessionInfo;
  const zone = (work: SessionInfo[], tasks: TaskInfo[]) => sceneOf({ nodes: [{ id: 'n', name: 'desk', online: true }] as unknown as NodeInfo[], accounts: [], hub: null, plugins: [], tasks, work, her: null, logins: [], suggestions: new Map() })[0];
  const said = (z: ReturnType<typeof zone>) => [z.tone, z.unsolved, z.cards.map((c) => `${c.id} ${toneInZone(c)}${cardUnsolved(c) ? ' unsolved' : ''}`)];
  const failed = task(5, 'residual', { sessionId: 'bb' });
  assert.deepEqual(said(zone([at('a'), at('bb')], [failed])), ['done', true, ['s:bb done unsolved', 's:a quiet']]);
  assert.deepEqual(said(zone([at('a'), at('bb')], [failed, task(4, 'solved')])), ['done', true, ['s:bb done unsolved', 't:4 done', 's:a quiet']], 'nor is the sign of the one that was solved over it');
  assert.deepEqual(said(zone([at('a', 'busy'), at('bb', 'busy')], [task(6, 'working', { sessionId: 'a' }), failed])), ['working', true, ['s:bb working unsolved', 's:a working']], 'what works says that first');
});

test('A-25 AC-5: a failure is Lysica\'s first: no decision card, nothing counted, and its computer\'s zone is done in that same shape', () => {
  const tasks = [task(4, 'solved'), task(5, 'residual')], [zone] = zonesOf(tasks);
  assert.deepEqual([zone.tone, zone.unsolved, zonesOf([task(4, 'solved')])[0].unsolved], ['done', true, undefined]);
  assert.deepEqual(zone.cards.map((c) => [c.id, c.tone]), [['t:4', 'done'], ['t:5', 'done']]);
  const n = countTones(zonesOf(tasks));
  assert.deepEqual([n['needs-you'], n.broken], [0, 0]);
  assert.deepEqual(decisions({ online: new Set(['n']), sessions: [], everyone: [], suggestions: new Map(), tasks }), []);
});

/** What the canvas draws of the tasks, and what the hub was asked for. */
function Drawn({ tidied, shown }: { tidied: number; shown: boolean }) { const { tasks, look } = useTasksDrawn(tidied, shown); return createElement('i', { 'data-testid': 'tasks', 'data-look': String(look) }, tasks.map((t) => t.id).join(' ')); }
const saw = (id: number) => localStorage.setItem('fleet.lysica.seen', String(id));

test('A-25 AC-5: seen, its card stays as long as the owner looks at the map, and goes as they next look elsewhere; what another device showed goes with the answer of the hub as they come back', async () => {
  let tasks = [task(1, 'working'), task(4, 'solved', { toldIn: 50 }), task(5, 'residual', { toldIn: null })];
  hub.set('/api/tasks', (_, q) => (assert.deepEqual([q.get('active'), q.get('unseen')], ['1', '1']), { tasks }));
  saw(40);
  const socket = hubSocket();
  wsManager.start();
  await socket.opens({});
  const p: Drawn = await draw(createElement(Drawn, { tidied: 0, shown: true })), now = async (tidied: number, shown = true) => { await p.show(createElement(Drawn, { tidied, shown })); await answered(); return p.text('tasks'); };
  await answered();
  assert.deepEqual([p.text('tasks'), p.props('tasks')['data-look']], ['1 4 5', '0'], 'the cards are placed with these');
  // Her sentence stood over her line: the hub gives it no more, as another task's event has the page ask again.
  saw(60);
  tasks = [task(1, 'working'), task(5, 'residual', { toldIn: null })];
  await socket.says({ t: 'event', event: { id: 61, at: '1970-01-01T00:00:00Z', kind: 'task.claimed', sessionId: 's', data: {} } });
  await answered();
  assert.deepEqual([p.text('tasks'), p.props('tasks')['data-look']], ['1 5 4', '0'], 'nothing goes from under their eyes, nor to another place');
  assert.equal(await now(1), '1 5', 'the holes were closed: a page was opened, or everything asked for');
  // One she is still to tell of has not been seen, whatever they saw of her. The other device showed it while this one was away.
  await looked(false);
  assert.equal(await now(1, false), '1 5');
  tasks = [task(1, 'working')];
  let come = () => undefined as void;
  hub.set('/api/tasks', () => new Promise((yes) => { come = () => yes({ tasks }); }));
  await looked(true);
  assert.equal(await now(1, true), '1 5', 'until the hub has said so');
  come();
  await answered();
  assert.deepEqual([p.text('tasks'), p.props('tasks')['data-look']], ['1', '2']);
  assert.ok(calls.some((c) => c.path === '/api/tasks'));
  await p.close();
});

/** The page with its socket, and these on the map: one that goes on, two whose end the owner has yet to see. `turned`: they look elsewhere, or come back. */
const onMap = async () => {
  hub.set('/api/tasks', () => ({ tasks: [task(1, 'working'), task(4, 'solved', { toldIn: 50 }), task(5, 'residual', { toldIn: null })] }));
  saw(40);
  const socket = hubSocket();
  wsManager.start();
  await socket.opens({});
  const p = await draw(createElement(Drawn, { tidied: 0, shown: true })), turned = async (shown: boolean) => { await looked(shown); await p.show(createElement(Drawn, { tidied: shown ? 0 : 1, shown })); await answered(); };
  await answered();
  assert.equal(p.text('tasks'), '1 4 5');
  return { p, socket, turned, now: () => [p.text('tasks'), p.props('tasks')['data-look']], asks: () => calls.filter((c) => c.path === '/api/tasks').length };
};
const nothingCounted = () => { assert.equal(localStorage.getItem('fleet.lysica.seen'), '40'); assert.deepEqual(calls.filter((c) => c.path.startsWith('/api/state')), []); };

test('A-25 AC-5: as the phone is unlocked the cards stand there as they did for as long as the hub\'s answer is out; with it only what another device showed goes, and what ended meanwhile comes', async () => {
  // As it was put away the hub answered once more, or the phone slept before it could.
  for (const slept of [false, true]) {
    wsManager.stop(); newPage();
    const { p, turned, now } = await onMap();
    if (slept) hub.set('/api/tasks', () => new Promise(() => undefined));
    await turned(false);
    let tells = (_: TaskInfo[]) => undefined as void;
    hub.set('/api/tasks', () => new Promise((yes) => { tells = (tasks) => yes({ tasks }); }));
    await turned(true);
    assert.deepEqual(now(), ['1 4 5', slept ? '0' : '1']);
    await wait(800);
    assert.deepEqual(now(), ['1 4 5', slept ? '0' : '1']);
    // The other device showed what she said of 4. This page has not been told that yet: it goes by the hub's word alone.
    tells([task(1, 'working'), task(6, 'solved', { toldIn: null }), task(5, 'residual', { toldIn: null })]);
    await answered();
    assert.deepEqual(now(), ['1 6 5', '2']);
    nothingCounted();
    await p.close();
  }
});

test('A-25 AC-5: what the hub gave no more while the page was away does not stand there again as the owner comes back', async () => {
  const { p, socket, turned, now } = await onMap();
  await turned(false);
  hub.set('/api/tasks', () => ({ tasks: [task(1, 'working'), task(5, 'residual', { toldIn: null })] }));
  await socket.says({ t: 'event', event: { id: 61, at: '1970-01-01T00:00:00Z', kind: 'task.claimed', sessionId: 's', data: {} } });
  await answered();
  hub.set('/api/tasks', () => new Promise(() => undefined));
  await turned(true);
  assert.deepEqual(now(), ['1 5', '1']);
  await p.close();
});

test('A-25 AC-5: a hub that did not answer is asked for the tasks again every 5 s while the page is connected, and the cards stay until it has; without a connection it is asked as that is back', async () => {
  const { p, socket, turned, now, asks } = await onMap();
  await turned(false);
  hub.set('/api/tasks', () => { throw new TypeError('Failed to fetch'); });
  await turned(true);
  const before = asks();
  await wait(4900);
  assert.deepEqual([now(), asks()], [['1 4 5', '1'], before]);
  hub.set('/api/tasks', () => { throw refusal('the hub is starting', 503); });
  await wait(100);
  await answered();
  assert.deepEqual([now(), asks()], [['1 4 5', '1'], before + 1]);
  await socket.gone();
  await wait(20_000);
  assert.deepEqual([now(), asks()], [['1 4 5', '1'], before + 1], 'nobody is asked out there');
  await socket.opens({});
  await answered();
  assert.equal(asks(), before + 2);
  hub.set('/api/tasks', () => ({ tasks: [task(1, 'working'), task(5, 'residual', { toldIn: null })] }));
  await wait(5000);
  await answered();
  assert.deepEqual([now(), asks()], [['1 5', '2'], before + 3]);
  await wait(20_000);
  assert.equal(asks(), before + 3, 'it answered');
  nothingCounted();
  await p.close();
});

test('A-25 AC-5: a page whose first question for the tasks failed has their cards once the hub answers', async () => {
  await (await onMap()).p.close();
  hub.set('/api/tasks', () => { throw new TypeError('Failed to fetch'); });
  const p = await draw(createElement(Drawn, { tidied: 0, shown: true }));
  await answered();
  assert.equal(p.text('tasks'), '');
  hub.set('/api/tasks', () => ({ tasks: [task(4, 'solved', { toldIn: 50 })] }));
  await wait(5000);
  await answered();
  assert.equal(p.text('tasks'), '4');
  await p.close();
});
