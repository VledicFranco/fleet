// Only Fleet's own sentences say the commander's name (`named`): what they quote, a profile's or a session's name, a reason
// Fleet does not know, keeps its words, the word "Lysica" in them too (UX.md: a yes shows what it allows as it is).
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { AccountInfo, FleetEvent, NodeInfo, SessionInfo } from '@fleet/protocol';
import { sessionName, ui } from '../data/index.ts';
import { draw, newPage } from '../page.testkit.ts';
import { commands } from '../commander.testkit.ts';
import { attention } from './attention.ts';
import { momentToast } from './events.ts';
import { whenText } from './format.ts';
import { taskReasonText } from './tasks.ts';
import { profileSwitchText } from './vault.ts';
import { EventList } from './widgets.tsx';

beforeEach(async () => { newPage(); await commands('aurora'); });
afterEach(() => commands('lysica'));

const session = (more: object) => ({ id: 's', name: 's', nodeId: 'n', role: 'worker', state: 'idle', cwd: '/w', ...more }) as unknown as SessionInfo;

test('a card\'s reason: Fleet\'s own says her name, what a session asks keeps its words', () => {
  assert.equal(attention(session({}), 2, true)?.text, '2 suggestions from Aurora waiting');
  const asked = { tool: 'Bash', summary: 'git commit -m "Lysica keeps her memory"' };
  assert.equal(attention(session({ state: 'awaiting-permission', pendingPermission: asked }), 0, true)?.text, 'Wants to use Bash: git commit -m "Lysica keeps her memory"');
});

test('a task\'s reason: Fleet\'s own says her name, one it does not know is shown as it came', () => {
  assert.equal(taskReasonText('supervisor_budget'), 'Aurora\'s budget has no worker free');
  assert.equal(taskReasonText('Lysica\'s notes are locked'), 'Lysica\'s notes are locked');
});

test('a browser profile\'s switch: Fleet\'s own words say her name, the profile\'s and the session\'s keep theirs', () => {
  assert.deepEqual(profileSwitchText({ name: 'Lysica-work', inUse: null }, true, () => ''), { title: 'Aurora may use Lysica-work', body: 'She can start a session signed in with this profile.' });
  const off = profileSwitchText({ name: 'Lysica-work', inUse: 'x' }, false, () => 'Lysica notes');
  assert.equal(off.title, 'Lysica-work is yours alone');
  assert.equal(off.body, 'Aurora can no longer start a session with it, nor restart or move a session she started with it. Lysica notes still has it open: stop that session to end its use now.');
});

test('a session\'s name as the page shows it: hers by the name she goes by, any other as it is', () => {
  const s = (name: string, role: string) => ({ name, role });
  assert.deepEqual([s('Lysica', 'supervisor'), s('ops', 'supervisor'), s('Lysica-old', 'supervisor'), s('Lysica', 'worker')].map(sessionName), ['Aurora', 'ops', 'Lysica-old', 'Lysica']);
});

test('a toast says her session by the name she goes by, another session and an account by theirs', () => {
  const sessions = [session({ id: 'her', name: 'Lysica', role: 'supervisor' }), session({ id: 'notes', name: 'Lysica-notes' })];
  const accounts = [{ id: 'a2', name: 'second' }] as unknown as AccountInfo[];
  const ev = (kind: string, more: object = {}) => ({ id: 1, at: '2026-01-01T00:00:00Z', kind, actor: 'system', data: {}, ...more }) as unknown as FleetEvent;
  assert.deepEqual(momentToast(ev('rotation.complete', { sessionId: 'her', data: { to: 'a2' } }), sessions, accounts), { tone: 'ok', title: 'Aurora switched accounts and kept going', body: 'Now on second' });
  assert.equal(momentToast(ev('rotation.complete', { sessionId: 'her', data: { to: 'a2', resumed: false } }), sessions, accounts)?.title, 'Aurora switched accounts', 'nothing had it go on');
  assert.equal(momentToast(ev('rotation.unavailable', { sessionId: 'notes' }), sessions, accounts)?.title, 'Lysica-notes is out of usage');
  assert.equal(momentToast(ev('rotation.failed', { sessionId: 'gone' }), sessions, accounts)?.title, 'A session is out of usage');
  assert.deepEqual(momentToast(ev('account.depleted', { accountId: 'a2' }), sessions, accounts), { tone: 'warn', title: 'second ran out of usage' });
  assert.equal(momentToast(ev('node.disconnected', { data: { name: 'beta' } }), sessions, accounts)?.title, 'beta went offline');
  assert.equal(momentToast(ev('node.disconnected', { data: { name: 'beta', update: true } }), sessions, accounts), null);
  assert.equal(momentToast(ev('session.state'), sessions, accounts), null);
});

test('a toast says that a session goes on by itself after a restart, or that its work stays where nobody else says so; nothing for one its card asks about in the tray, or that came back with nothing cut', () => {
  const sessions = [session({ id: 'her', name: 'Lysica', role: 'supervisor' }), session({ id: 'w', name: 'builder' })];
  const said = (kind: string, sessionId: string, data: object) => momentToast({ id: 1, at: '2026-01-01T00:00:00Z', kind, actor: 'system', sessionId, data } as unknown as FleetEvent, sessions, []);
  assert.deepEqual(said('cut.resumed', 'her', { cut: 'turn' }), { tone: 'ok', title: 'Aurora goes on by itself', body: 'Its computer restarted in the middle of its turn.' });
  assert.deepEqual(said('cut.resumed', 'w', { cut: 'question' }), { tone: 'ok', title: 'builder goes on by itself', body: 'Its computer restarted while a question of its waited for an answer. It asks again if it still needs one.' });
  assert.deepEqual(said('cut.left', 'w', { cut: 'turn', why: 'its conversation was not there', fresh: true }), { tone: 'warn', title: 'builder does not go on by itself', body: 'Its computer restarted in the middle of its turn: its conversation was not there' });
  assert.equal(said('cut.left', 'w', { cut: 'turn', why: 'You could not be asked', unasked: true })?.tone, 'warn');
  assert.equal(said('cut.asked', 'w', { cut: 'turn', why: 'x', card: 'c1' }), null, 'its card stands in the tray (UX.md rule 14)');
  assert.deepEqual([said('cut.left', 'w', { cut: 'turn', why: 'its task has ended' }), said('session.resumed', 'w', { cut: 'turn' }), said('session.resumed', 'w', { reason: 'node-restart' })], [null, null, null]);
});

test('several sessions of one computer that go on by themselves are one toast, which counts them; those of another computer, and earlier ones, are not in it', () => {
  const sessions = ['a', 'b', 'c', 'd'].map((id) => session({ id, name: id })), nodes = [{ id: 'n1', name: 'laptop' }] as unknown as NodeInfo[];
  const went = (id: number, sessionId: string, nodeId = 'n1', s = id) => ({ id, at: new Date(Date.parse('2026-01-01T00:00:00Z') + s * 1000).toISOString(), kind: 'cut.resumed', actor: 'system', sessionId, nodeId, data: { cut: 'turn' } }) as unknown as FleetEvent;
  const events = [went(1, 'd', 'n1', -300), went(2, 'a'), went(3, 'b', 'n2'), went(4, 'b'), went(5, 'b'), went(6, 'c')];
  const said = (id: number) => momentToast(events.find((e) => e.id === id)!, sessions, [], { nodes, events });
  assert.deepEqual([said(2), said(6)], [
    { tone: 'ok', title: 'a goes on by itself', body: 'Its computer restarted in the middle of its turn.', key: 'cut.resumed n1' },
    { tone: 'ok', title: '3 sessions on laptop go on by themselves', body: 'Its restart had cut their work.', key: 'cut.resumed n1' },
  ]);
  const shown = () => ui.get().toasts.map((t) => t.title);
  const [warned, first, all] = [{ tone: 'warn' as const, title: 'x does not go on by itself' }, said(2)!, said(6)!];
  ui.toast(warned.tone, warned.title);
  for (const t of [first, all]) ui.toast(t.tone, t.title, t.body, t.key);
  assert.deepEqual(shown(), [warned.title, all.title], 'it takes the place of the one before, and pushes no warning out');
  for (const t of ui.get().toasts) ui.dismiss(t.id);
});

test('an event of her own session that she did herself names her once; the owner\'s there, and hers in another session, one with her name too, name both', async () => {
  const names: Record<string, string> = { her: 'Aurora', notes: 'Lysica-notes', twin: 'Aurora' };
  const line = async (actor: string, sessionId: string) => {
    const e = { id: 1, at: '2026-01-01T00:00:00Z', kind: 'audit.card.create', actor, sessionId, data: {} } as unknown as FleetEvent;
    const p = await draw(createElement(EventList, { events: [e], sessionName: (id) => names[id], isHers: (id) => id === 'her', testId: 'events' }));
    const text = p.text('events') ?? '';
    await p.close();
    const [says, when] = ['A decision card asks you', whenText(e.at)];
    return text.startsWith(says) && text.endsWith(when) ? text.slice(says.length, -when.length) : text;
  };
  assert.deepEqual([await line('supervisor', 'her'), await line('human', 'her'), await line('supervisor', 'notes'), await line('supervisor', 'twin'), await line('system', 'her')], ['Aurora', 'Aurorayou', 'Lysica-notesAurora', 'AuroraAurora', 'Aurora']);
});
