// What is on the canvas (ADR-017): the hub's state as zones of cards. A computer is a zone with its sessions and the
// tasks that have none, yet or no more; the owner's life is the plugins' cards; Lysica's board is what she pinned; the machine is
// the accounts and what Fleet runs; the objectives are what all of it is for (H-13, workstreams/). Each card carries its state
// (kit/tone.tsx) and a zone shows its most urgent one. Which session runs on which account (H-14), what works on an objective
// and what that is part of are ties between their cards.
// Pure: layout.ts places it, cards.tsx draws it.
import type { AccountInfo, DomainBrief, HubInfo, NodeInfo, PluginCard, PluginInstance, PluginState, SessionInfo, TaskInfo, Workstream } from '@fleet/protocol';
import { byHand } from '@fleet/protocol/browser';
import { accountTone, cardKey, cardTone, domainShown, isLoginOpen, nodeTone, sessionTone, silent, taskEnded, taskTone, taskUnsolved, worstTone, type DomainShown, type Tone, type Trouble } from '../kit/index.ts';
import { browsingLine } from '../browser/index.ts';
import { herSession, isLysica } from '../lysica/index.ts';
import { objectivesOf } from '../workstreams/index.ts';
import type { Side } from './layout.ts';
import type { Move } from './moves.ts';

/** The account a session runs on, by its name, and while its move shows the one it left (not once that one is removed). */
export interface OnAccount { account: string; movedFrom?: string }

export type Card = { id: string; rows: number; tone: Tone } & (
  | OnAccount & { kind: 'session'; session: SessionInfo; suggestions: number; task: TaskInfo | null; domain: DomainShown | null;
      /** The question of the decision card it waits on (H-9), while that is open; why the owner's answer has not reached it yet. */
      asks: string | null; answerWaits: string | null;
      /** While its browser is open (W-2): what it is doing there, in a few words. */
      browsing?: string | null }
  | { kind: 'task'; task: TaskInfo; domain: DomainShown | null }
  | { kind: 'objective'; workstream: Workstream; domain: DomainShown | null;
      /** What it is part of, by its name. */
      partOf: string | null;
      /** The sessions that work on it, by name; the cards tied to it: theirs, and those of its tasks that have no session. */
      workers: string[]; ties: string[] }
  | { kind: 'account'; account: AccountInfo; computer: string | null; running: number; login: string | null;
      /** Another computer has an account of this name: the card says whose this one is. */
      namesake?: boolean }
  | { kind: 'release'; hub: HubInfo; behind: number; /** How many computers their owner updates by hand: what those run is not known. */ own: number }
  | { kind: 'plugin'; plugin: PluginState; card: PluginCard }
  | { kind: 'trouble'; plugin: PluginState; instance: PluginInstance; trouble: Trouble }
  | { kind: 'invite'; what: 'session' | 'account' | 'plugins' | 'computer'; node: NodeInfo | null; plugins: PluginState[] });

export interface Zone {
  id: string; side: Side; kind: 'computer' | 'life' | 'board' | 'machine' | 'objectives';
  title: string; tone: Tone; cards: Card[]; node: NodeInfo | null;
  /** A computer that starts no new worker: its sessions are past the limit, or that cannot be read (O-12). The owner's to put right. */
  full?: boolean;
  /** A task in it ended unsolved (`cardUnsolved`): where the zone is `done`, it is in that shape. */
  unsolved?: boolean;
}

/** The task it is of, or that its session worked on, once that ended: on the canvas only until the owner has seen it (A-25, ended.ts). */
export const endedOn = (c: Card): TaskInfo | null => ((c.kind === 'task' || c.kind === 'session') && c.task && taskEnded(c.task) ? c.task : null);
/** Whether that is not solved: done, in a shape of its own. */
export const cardUnsolved = (c: Card): boolean => { const t = endedOn(c); return !!t && taskUnsolved(t); };
/** Its state as its zone says it: a session at rest whose task ended has that to say. */
export const toneInZone = (c: Card): Tone => (c.tone === 'quiet' && endedOn(c) ? 'done' : c.tone);

export interface SceneIn {
  nodes: NodeInfo[]; accounts: AccountInfo[]; hub: HubInfo | null; plugins: PluginState[]; tasks: TaskInfo[];
  /** The live workers: Lysica is the middle of the canvas, not one of them. */
  work: SessionInfo[];
  her: SessionInfo | null;
  /** Sessions open to log an account in. */
  logins: SessionInfo[];
  suggestions: ReadonlyMap<string, number>;
  /** The owner's objectives (workstreams/ `useWorkstreams`), the to-dos among them, which are not on the map. */
  workstreams?: readonly Workstream[];
  /** The owner's domains (FleetState.domains); none: nothing's is shown. */
  domains?: readonly DomainBrief[];
  /** By session: what it asks the owner by a decision card (kit `askedBy`), and why an answer has not reached it (`answerWaits`). */
  asks?: ReadonlyMap<string, string>;
  answerWaits?: ReadonlyMap<string, string>;
  /** The computers that start no new worker until the owner acts, by their last reading (kit `useFull`). */
  full?: ReadonlySet<string>;
  /** The sessions that just moved to another account (moves.ts). */
  moves?: readonly Move[];
  /** On a phone's tall canvas every card is one row: what is in it is read opened, and more of them fit. */
  compact?: boolean;
}

/**
 * The sessions that run, told apart. `her`: the one Lysica is now, by her own rule (her conversation and her face go by it too).
 * `hers`: every one of hers, because an older one on another computer may ask something too, and only the tray would say so.
 */
export function liveOf(sessions: SessionInfo[], nodes: NodeInfo[], retired?: readonly string[]) {
  const running = sessions.filter((s) => s.state !== 'exited');
  return {
    her: herSession(sessions, nodes, retired), hers: running.filter(isLysica),
    work: running.filter((s) => (s.role === 'worker' || s.role === 'supervisor') && !isLysica(s)),
    logins: running.filter(isLoginOpen),
  };
}

const ROWS = { s: 1, m: 2, l: 3 } as const;

/** A name tells an account from the others of its computer only: whether one of another computer has it too. */
const namesake = (a: AccountInfo, accounts: readonly AccountInfo[]): boolean => accounts.some((b) => b.id !== a.id && b.name === a.name);

/** `nodes`: for Lysica, who stands in no computer's zone: hers is named where an account's name alone leaves it open. */
export function onAccount(s: SessionInfo, accounts: readonly AccountInfo[], moves: readonly Move[] = [], nodes: readonly NodeInfo[] = []): OnAccount {
  const name = (id: string | undefined) => {
    const a = accounts.find((x) => x.id === id), node = a && nodes.find((n) => n.id === a.nodeId);
    return a && node && namesake(a, accounts) ? `${a.name} on ${node.name}` : a?.name;
  };
  const movedFrom = name(moves.find((m) => m.session === s.id)?.from);
  return { account: name(s.accountId) ?? s.accountId, ...(movedFrom === undefined ? {} : { movedFrom }) };
}

export function sceneOf(o: SceneIn): Zone[] {
  const online = new Map(o.nodes.map((n) => [n.id, n.online]));
  const zone = (z: Omit<Zone, 'tone'>): Zone => ({ ...z, tone: worstTone(z.cards.filter((c) => c.kind !== 'invite').map(toneInZone)), ...(z.cards.some(cardUnsolved) ? { unsolved: true } : {}) });
  const invite = (what: Extract<Card, { kind: 'invite' }>['what'], node: NodeInfo | null = null, rows = 1): Card =>
    ({ id: `invite:${what}:${node?.id ?? ''}`, kind: 'invite', what, node, rows, tone: 'quiet', plugins: what === 'plugins' ? o.plugins.filter((p) => p.info?.multiple) : [] });

  const zones: Zone[] = [];
  const pluginCards = (p: PluginState) => cardsOf(p, o.compact ?? false);
  const board = o.plugins.filter((p) => p.info?.place === 'board');
  if (board.some((p) => p.cards.length)) zones.push(zone({ id: 'board', side: 'north', kind: 'board', title: 'Board', node: null, cards: board.flatMap(pluginCards) }));

  /** Whose browser a session joined is said by that one's name: Lysica has one too. */
  const browsers = o.her ? [...o.work, o.her] : o.work;
  const byName = [...o.nodes].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  for (const node of byName) {
    const mine = o.work.filter((s) => s.nodeId === node.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    const tasks = o.tasks.filter((t) => t.nodeId === node.id);
    const cards: Card[] = mine.map((session) => {
      const suggestions = o.suggestions.get(session.id) ?? 0;
      const asks = o.asks?.get(session.id) ?? null;
      return {
        id: `s:${session.id}`, kind: 'session', rows: 1, session, ...onAccount(session, o.accounts, o.moves), suggestions,
        asks, answerWaits: o.answerWaits?.get(session.id) ?? null, browsing: browsingLine(session, browsers),
        task: tasks.find((t) => t.sessionId === session.id) ?? null, tone: sessionTone(session, suggestions, node.online, asks), domain: domainShown(session, o.domains),
      };
    });
    const here = new Set(mine.map((s) => s.id));
    for (const task of tasks) if (!task.sessionId || !here.has(task.sessionId)) cards.push({ id: `t:${task.id}`, kind: 'task', rows: 1, task, tone: taskTone(task, node.online), domain: domainShown(task, o.domains) });
    // The end of one is news: where a phone shows no more than the first cards of a zone, it is among them.
    cards.sort((a, b) => Number(!!endedOn(b)) - Number(!!endedOn(a)));
    if (!cards.length) cards.push(invite('session', node));
    const z = zone({ id: `n:${node.id}`, side: 'east', kind: 'computer', title: node.name, node, cards });
    const own = nodeTone(node.online, o.full?.has(node.id) ?? false);
    zones.push({ ...z, tone: node.online ? worstTone([own, z.tone]) : z.tone === 'needs-you' ? z.tone : own, ...(own === 'needs-you' ? { full: true } : {}) });
  }
  if (!o.nodes.length) zones.push(zone({ id: 'n:none', side: 'east', kind: 'computer', title: 'Computers', node: null, cards: [invite('computer')] }));

  const life = o.plugins.filter((p) => p.info?.place !== 'board');
  if (life.length) {
    const cards = life.flatMap(pluginCards);
    zones.push(zone({ id: 'life', side: 'west', kind: 'life', title: 'Life', node: null, cards: cards.length ? cards : [invite('plugins', null, Math.max(2, Math.ceil(life.filter((p) => p.info?.multiple).length / 2)))] }));
  }

  const machine: Card[] = [...o.accounts].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)).map((account) => ({
    id: `a:${account.id}`, kind: 'account', rows: 1, account, tone: accountTone(account, online.get(account.nodeId) ?? false),
    computer: o.nodes.length > 1 ? o.nodes.find((n) => n.id === account.nodeId)?.name ?? null : null,
    running: [...o.work, ...(o.her ? [o.her] : [])].filter((s) => s.accountId === account.id).length,
    login: o.logins.find((s) => s.accountId === account.id)?.id ?? null,
    ...(namesake(account, o.accounts) ? { namesake: true } : {}),
  }));
  if (!machine.length && o.nodes.length) machine.push(invite('account'));
  if (o.hub) {
    const r = o.hub.rollout;
    const tone: Tone = o.hub.releasing || r?.state === 'running' ? 'working' : r?.state === 'failed' ? 'broken' : 'quiet';
    const all = o.hub.release ? o.nodes : [], own = all.filter(byHand).length; // from a folder itself, it has no release to be behind
    machine.push({ id: 'release', kind: 'release', rows: 1, hub: o.hub, tone, own, behind: all.filter((n) => n.online && !byHand(n) && n.release !== o.hub!.release).length });
  }
  if (machine.length) zones.push(zone({ id: 'machine', side: 'south', kind: 'machine', title: 'Engine room', node: null, cards: machine }));
  const objectives = objectiveCards(o, zones);
  // Last: on a low screen, where all stand in one row, it is the outermost on its side and moves none of the others.
  if (objectives.length) zones.push(zone({ id: 'objectives', side: 'beyond', kind: 'objectives', title: 'Objectives', node: null, cards: objectives }));
  return zones;
}

/** An objective works while one of the cards tied to it does. What asks for the owner is that card's own to say: an objective is never amber, and is no second count of it. */
function objectiveCards(o: SceneIn, zones: readonly Zone[]): Card[] {
  const drawn = new Map(zones.flatMap((z) => z.cards).map((c) => [c.id, c]));
  return objectivesOf({ workstreams: o.workstreams ?? [], tasks: o.tasks, domains: o.domains }).map(({ workstream, domain, parent, tasks }): Card => {
    const tied = [...new Set(tasks.map((t) => drawn.get(`s:${t.sessionId}`) ?? drawn.get(`t:${t.id}`)))].filter((c) => c !== undefined);
    return {
      id: `w:${workstream.id}`, kind: 'objective', rows: 1, workstream, domain, partOf: parent?.objective ?? null, tone: tied.some((c) => c.tone === 'working') ? 'working' : 'quiet',
      workers: tied.flatMap((c) => (c.kind === 'session' ? [c.session.name] : [])), ties: tied.map((c) => c.id),
    };
  });
}

function cardsOf(plugin: PluginState, compact: boolean): Card[] {
  return [
    ...plugin.cards.map((card): Card => ({ id: `p:${cardKey(plugin.id, card)}`, kind: 'plugin', plugin, card, rows: compact ? 1 : ROWS[card.size ?? 's'] ?? 1, tone: cardTone(plugin, card) })),
    ...silent(plugin).map(({ instance, trouble }): Card => ({ id: `x:${instance.id}`, kind: 'trouble', plugin, instance, trouble, rows: 1, tone: trouble.tone })),
  ];
}

/**
 * A session's card, or Lysica (`lysica`), tied to the card of the account it runs on (`moved`: since a moment ago) or has just `left`. Always `now`: what works on an
 * objective, tied to its card, and an objective, tied to the one it is part of.
 */
export interface Tie { from: string; to: string; how: 'now' | 'moved' | 'left' }

/** Every tie of what is on the canvas; none to what has no card. `her`: Lysica, who has none of her own. */
export function tiesOf(zones: readonly Zone[], her: SessionInfo | null, moves: readonly Move[]): Tie[] {
  const cards = zones.flatMap((z) => z.cards), there = new Set(cards.map((c) => c.id));
  const runs = [...cards.flatMap((c) => (c.kind === 'session' ? [{ from: c.id, s: c.session }] : [])), ...(her ? [{ from: 'lysica', s: her }] : [])];
  return [
    ...runs.flatMap(({ from, s }): Tie[] => {
      const move = moves.find((m) => m.session === s.id);
      return [...(move ? [{ from, to: `a:${move.from}`, how: 'left' as const }] : []), { from, to: `a:${s.accountId}`, how: move ? 'moved' : 'now' }];
    }),
    ...cards.flatMap((c): Tie[] => (c.kind !== 'objective' ? [] : [
      ...c.ties.map((from) => ({ from, to: c.id, how: 'now' as const })), ...(c.workstream.parent === undefined ? [] : [{ from: c.id, to: `w:${c.workstream.parent}`, how: 'now' as const }]),
    ])),
  ].filter((t) => there.has(t.to));
}

/** Whether a card is counted, and one the owner is taken to from there: not an empty place, nor an objective, whose state is that of the cards tied to it. */
export const isCounted = (c: Card): boolean => c.kind !== 'invite' && c.kind !== 'objective';
/** How many things are in each state, over everything that stands for work or an account's news. What needs the owner the status line counts by the tray instead (decisions/): one card may hold several. */
export function countTones(zones: readonly Zone[]): Record<Tone, number> {
  const n: Record<Tone, number> = { 'needs-you': 0, broken: 0, working: 0, done: 0, quiet: 0, unknown: 0 };
  for (const z of zones) for (const c of z.cards) if (isCounted(c)) n[c.tone]++;
  return n;
}
