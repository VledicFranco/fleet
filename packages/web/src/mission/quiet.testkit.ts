// The page over a fleet as the tests of what it says of what waits draw it (H-22: quiet.test.ts, quiet-known.test.ts, quiet-unread.test.ts): the fleet and what
// the hub says of it, the hub's answers for the tasks and for what the computers take, and the page itself with the hub's socket.
import { registerHooks } from 'node:module';
import { createElement } from 'react';
import type { AccountInfo, NodeInfo, PluginState, SessionInfo } from '@fleet/protocol';
import { personas, wsManager } from '../data/index.ts';
import { answered, draw, hub, hubSocket, newPage, put, reading, wait, withoutStylesheets } from '../page.testkit.ts';

withoutStylesheets();
// React Flow measures a real page. What the canvas is told to show is kept: a count that goes to a card tells it which.
registerHooks({ load: (url, context, next) => (url.endsWith('/mission/Canvas.tsx') ? { format: 'module', source: 'import { Component } from "react"; export class Canvas extends Component { show(id) { globalThis.__shown.push(id); } render() { return null; } }', shortCircuit: true } : next(url, context)) });
const { Mission } = await import('./Mission.tsx');
export const shown: string[] = [];
(globalThis as { __shown?: string[] }).__shown = shown;

export const node = (id: string, name: string, online = true) => ({ id, name, online }) as unknown as NodeInfo;
export const account = { id: 'a1', name: 'main', nodeId: 'n1', status: 'ready' } as unknown as AccountInfo;
export const idle = { id: 's1', name: 'shop', nodeId: 'n1', accountId: 'a1', role: 'worker', state: 'idle', cwd: '/w/shop', createdAt: '2026-01-01T00:00:00Z', stateAt: '2026-01-01T00:00:00Z' } as unknown as SessionInfo;
export const busy = { ...idle, state: 'busy' } as unknown as SessionInfo;
export const asks = { ...idle, id: 's2', name: 'api', state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: 'ls', at: '2026-01-01T00:00:00Z' } } as unknown as SessionInfo;
export const wrote = (id: string, name: string) => ({ id, title: name, tone: 'quiet', message: true, detail: 'Lunch?', at: '2026-01-01T09:00:00Z', actions: [{ id: 'seen', label: 'Seen' }] });
export const slack = { id: 'slack', info: { icon: 'chat', multiple: true }, instances: [{ id: 'c1', title: 'Studio', health: 'ok', detail: null }], cards: [{ id: 'waiting', instance: 'c1', title: 'Studio', tone: 'quiet', headline: '3 conversations wait for you', at: '2026-01-01T00:00:00Z', blocks: [{ type: 'list', items: [wrote('1', 'Ana'), wrote('2', 'Luis'), wrote('3', 'Marta')] }] }] } as unknown as PluginState;
/** Two meetings at one hour: `on`, the day they are on. The calendar says nothing of a message. */
export const calendar = (on: string) => ({ id: 'calendar', info: { icon: 'calendar', multiple: true }, instances: [{ id: 'g1', title: 'Job', health: 'ok', detail: null }], cards: [{ id: 'day', title: 'Your day', tone: 'needs-you', headline: '1 clash', at: '2026-01-01T00:00:00Z', blocks: [{ type: 'list', title: 'For you', items: [{ id: 'x', instance: 'g1', title: '«Budget review» and «Dentist»', tone: 'needs-you', icon: 'alert', at: `${on}T15:15:00Z`, until: `${on}T16:00:00Z`, actions: [{ id: 'fine', label: 'It\'s fine' }] }] }] }] }) as unknown as PluginState;

/** The page over this fleet, on a desk or a phone held upright, the hub's socket open and nothing said over it yet. */
export const COMMANDER = { chosen: 'lysica', inForce: 'lysica', personas: [], problem: null };
/** A question of hers, asked by the session she was before this one: it stands in her conversation. */
export const hers = { id: 'c1', what: 'Ship the newsletter?', why: 'It is due today', options: [{ id: 'yes', label: 'Ship it', cost: 'nothing' }, { id: 'no', label: 'Hold it', cost: 'a day' }], recommend: 'yes', undo: 'tell her', asker: { kind: 'session', sessionId: 'her-before', name: 'lysica' }, by: 'supervisor', createdAt: '2026-01-01T00:00:00Z', until: '2026-01-03T00:00:00Z', state: 'open' };
/** One of Fleet's own: no session asks it, so nothing on the map is about it. */
export const fleets = { ...hers, id: 'c2', what: 'Keep the old backups?', asker: { kind: 'owner', name: 'Fleet' }, by: 'system' };

export const FULL = () => reading(8192, 1, { limitMb: 7168, refuses: 'node memory cap reached: its sessions take 8192 MB' });
/** What a hub answers of what the computers take: a reading of each that answers, as each reports it every 10 s (O-12); `full`: these start no new worker. */
export const read = (nodes: NodeInfo[], full: string[] = []) => ({ nodes: nodes.filter((n) => n.online).map((n) => ({ ...(full.includes(n.id) ? FULL() : reading(312, 1)).nodes[0], nodeId: n.id })) });
/** What the hub answers to the next requests for the tasks, the oldest first, and then «no task»; `after`: an answer that comes this much later. */
export const next: Array<() => unknown> = [];
export const tasksNext = () => (next.shift() ?? (() => ({ tasks: [] })))();
export const after = (ms: number, says: () => unknown) => () => new Promise((yes, no) => { setTimeout(() => { try { yes(says()); } catch (e) { no(e); } }, ms); });
/** A task that is done only when the owner says so. */
export const waits = { id: 7, objective: 'Ship the report', status: 'suspended', sessionId: null, nodeId: 'n1', cwd: '/w/shop', attempts: 1, maxAttempts: 3, updatedAt: '2026-01-01T00:00:00Z' };
export const taskEvent = (id: number) => ({ t: 'event', event: { id, at: '1970-01-01T00:00:00Z', kind: 'task.claimed', sessionId: 's1', data: {} } });

/**
 * `low`: a wide window that is low, where the tray is a sheet too. `cover`: a panel stands beside the canvas. `commander`: what the hub answers when asked who commands, and when.
 * `tasks`, `resources`: what it answers when asked for the tasks and for what the computers take, and when; else no task, and a reading of every computer that
 * answers, as a hub gives it once each has reported, with room on each (`full`: with none on desk).
 */
export async function page(o: { nodes?: NodeInfo[]; sessions?: SessionInfo[]; phone?: boolean; low?: boolean; full?: boolean; accounts?: AccountInfo[]; cover?: 'none' | 'side'; herShows?: string; commander?: Promise<object>; tasks?: () => unknown; resources?: () => unknown } = {}) {
  newPage();
  shown.length = 0;
  put('matchMedia', (q: string) => ({ matches: o.phone ? /max-width: 1000px|max-aspect-ratio/.test(q) : !!o.low && /max-height: 480px/.test(q), addEventListener: () => undefined, removeEventListener: () => undefined }));
  hub.set('/api/tasks', o.tasks ?? (() => ({ tasks: [] })));
  hub.set('/api/lysica/personas', () => o.commander ?? COMMANDER);
  const nodes = o.nodes ?? [node('n1', 'desk')];
  hub.set('/api/resources', o.resources ?? (() => read(nodes, o.full ? ['n1'] : [])));
  next.length = 0;
  const socket = hubSocket();
  wsManager.start();
  void personas.load(); // the app asks who commands (lysica/useLysica.ts, usePersonas)
  const p = await draw(createElement(Mission, { cover: o.cover ?? 'none', dialog: false, chat: { right: 0, bottom: 0 }, narrow: !!o.phone, herAsks: false, herShows: o.herShows ?? '' }));
  const fleet = { nodes, accounts: o.accounts ?? [account], sessions: o.sessions ?? [idle], hub: null };
  /** The hub greets, says all that waits, and answers what the page asked it as it opened: from then on all of it is told. */
  const heard = async (plugins: PluginState[] = [], cards: object[] = []) => { await socket.opens(fleet); await socket.says({ t: 'plugins', plugins }); await socket.says({ t: 'cards', cards }); await socket.says({ t: 'pong' }); await wait(3100); await answered(); };
  return { p, socket, fleet, heard, close: async () => { await p.close(); wsManager.stop(); } };
}
