// What the digest says of each record, pure (A-17): which of Fleet's records go in, in which order, and whose words may.
// The owner's words are the owner's. Lysica's go in only if nothing from outside was in her conversation when she wrote
// them: what she wrote after reading a worker, a page or a mail may carry its instructions, and a new conversation has
// nothing yet to make it doubt them. Of such a record she gets its id and state, and reads the words with the tool named.
import { atLeast, type Integrity } from '@fleet/harness';
import type { Episode, Fact } from '@fleet/memory';
import { accountRefused, askedTool, asksToChoose, EventSourceId, planRefused, WORKER_PREFERENCES, WORKERS_SUBJECT, type AccountInfo, type OutsideEvent, type SessionInfo, type Suggestion, type TaskInfo, type WaitsFor, type Workstream, type WorkstreamEntry } from '@fleet/protocol';
import { CHOOSING, lowest, trustOfWords } from '../rules/index.ts';
import { quote, type Item, type Section } from './text.ts';

/**
 * One card that waits for the owner's answer. `id`: `<what>:<its id>`, as an event's `ref` names it (`board:trip`).
 * `at`: when it was asked, when that is known. `lines`: how many of its lines wait. `integrity`: how far whoever wrote its
 * words could be trusted.
 */
export interface WaitingCard { id: string; question: string; at?: string; lines?: number; integrity: Integrity }
/** A plugin's connection the owner has to log in again (`auth`) or finish setting up (`setup`). */
export interface TroubledConnection { plugin: string; id: string; health: 'auth' | 'setup' }
/** Where the decision cards (H-9) nobody answered yet come from; until they exist there are none, and the board's stand for them (tray.ts). */
export interface CardSource { unanswered(): readonly WaitingCard[] }
export const NO_CARDS: CardSource = { unanswered: () => [] };

export interface Records {
  /** Decision cards, and the board's lines that ask the owner. */
  cards: readonly WaitingCard[];
  /** Those the owner has to log in to Claude, on a computer that answers. */
  accounts: readonly AccountInfo[];
  connections: readonly TroubledConnection[];
  /** What the other plugins found that waits for the owner. */
  found: readonly WaitingCard[];
  /** Outside events that wait for her to decide what they are worth (ADR-020), the oldest first, and how many wait. */
  events: { waiting: readonly OutsideEvent[]; total: number };
  suggestions: readonly Suggestion[];
  /** Those that wait for the owner, each with when it began to. */
  sessions: ReadonlyArray<{ session: SessionInfo; since: string }>;
  /** Active, and ended in the last day, the latest filed first. */
  tasks: readonly TaskInfo[];
  workstreams: { workstreams: readonly Workstream[]; total: number };
  /** On the open workstreams' timelines, newest first, none of them somebody else's words. */
  decisions: ReadonlyArray<{ workstream: number; entry: WorkstreamEntry }>;
  /** Null: this hub keeps no memory. */
  memory: { said: { latest: readonly Episode[]; total: number }; facts: readonly Fact[]; /** Those on how workers are managed. */ workers: readonly Fact[] } | null;
  nodeName: (id: string) => string;
}

export const HELD = 'words held back';
const NO_MEMORY = 'Not known: memory is off on this hub.';
const NOBODY_VOUCHED = 'None that Fleet knows to be the owner\'s own words. memory_search without a query shows what was said lately, whoever said it.';
/** What has no time comes last. */
const newestFirst = <T extends { at?: string }>(xs: readonly T[]): T[] => [...xs].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
/** A time as she reads it: to the minute, in UTC. */
export const when = (iso: string): string => `${iso.slice(0, 16).replace('T', ' ')}Z`;

/** Words that may be shown, or that they are held back. */
function words(text: string, max: number, trust: Integrity): { text: string; integrity: Integrity } {
  return atLeast(trust, 'model') ? { text: quote(text, max), integrity: trust } : { text: HELD, integrity: 'principal' };
}

export function digestSections(r: Records): Section[] {
  const suspended = r.tasks.filter((t) => t.status === 'suspended');
  const others = r.tasks.filter((t) => t.status !== 'suspended');
  const todos = r.workstreams.workstreams.filter((w) => w.todo);
  const facts = (title: string, kinds: readonly Fact['kind'][], most: number, max: number, rest: string, also: readonly Item[] = []): Section => {
    const all = r.memory?.facts.filter((f) => kinds.includes(f.kind) && !(f.kind === 'preference' && f.subject === WORKERS_SUBJECT)) ?? [];
    const items = all.filter((f) => atLeast(f.integrity, 'model')).map((f) => fact(f, max));
    return { title, items: also.length ? newestFirst([...items, ...also]) : items, total: all.length + also.length, most, rest, ...(r.memory ? {} : { away: NO_MEMORY }) };
  };
  return [
    // Every kind the tray shows (web decisions/decide.ts), though not in its order: the tray puts a blocked session first
    // and every plugin line last. Here the questions she put to the owner herself come first: after a /clear they are
    // what she is most likely to lose, and the section names ten at most.
    { title: 'Waiting for the owner', most: 10, rest: 'fleet_status and fleet_tasks show them, board_list the board\'s cards', items: [
      ...newestFirst(r.cards.map(card)), ...r.accounts.map((a) => account(a, r.nodeName)),
      ...newestFirst([...r.suggestions.map(suggestion), ...suspended.map((t) => task(t, r.nodeName)), ...r.sessions.map((s) => session(s.session, s.since, r.nodeName))]),
      ...r.connections.map(connection), ...r.found.map(card),
    ] },
    { title: 'What the owner last said to you, newest first', most: 6, rest: 'memory_search with only "owner"', items: r.memory?.said.latest.map(said) ?? [], total: r.memory?.said.total, away: r.memory ? NOBODY_VOUCHED : NO_MEMORY },
    { title: 'Outside events waiting for you, oldest first', most: 5, rest: 'fleet_events lists them, fleet_event_triage settles each', items: r.events.waiting.map(outside), total: r.events.total },
    { title: 'Open workstreams', most: 8, rest: 'fleet_workstreams', items: r.workstreams.workstreams.filter((w) => !w.todo).map(workstream), total: r.workstreams.total - todos.length },
    // Apart, or ten errands would push the trip out of the eight above (A-13).
    { title: 'Open to-dos, yours first', most: 6, rest: 'fleet_workstreams', items: [...todos.filter((w) => w.todo === 'lysica'), ...todos.filter((w) => w.todo !== 'lysica')].map(workstream) },
    { title: 'Tasks running, or ended in the last day', most: 8, rest: 'fleet_tasks shows them, fleet_task_brief the words of one', items: others.map((t) => task(t, r.nodeName)) },
    facts('Last decisions', ['decision'], 6, 200, 'memory_facts with kind "decision", fleet_workstream for a workstream\'s', r.decisions.map(decision)),
    // Only what the owner's credential kept: one of hers is a proposal until they tap it (ADR-038).
    { title: 'How the owner wants workers managed', most: WORKER_PREFERENCES.standing, rest: 'fleet_idle', items: (r.memory?.workers ?? []).filter((f) => f.author === 'owner').map((f) => fact(f, WORKER_PREFERENCES.chars)), ...(r.memory ? {} : { away: NO_MEMORY }) },
    facts('How the owner wants things', ['preference', 'procedure'], 7, 140, 'memory_facts'),
  ];
}

function card(c: WaitingCard): Item {
  const w = words(c.question, 140, c.integrity);
  return { text: `card ${c.id}${(c.lines ?? 1) > 1 ? `, ${c.lines} lines` : ''}${c.at ? `, asked ${when(c.at)}` : ''}: ${w.text}`, ...(c.at ? { at: c.at } : {}), integrity: w.integrity };
}

/** No time: the hub keeps none of when it was logged out or refused, nor of when a connection began to need the owner. */
const account = (a: AccountInfo, nodeName: (id: string) => string): Item =>
  ({ text: `account ${a.id} on ${quote(nodeName(a.nodeId), 60)}: ${accountRefused(a) ? 'Claude Code refuses it, for its plan has ended or is unpaid: only the owner can mend that' : 'not logged in to Claude, which only the owner can do'}`, integrity: 'principal' });

const connection = (c: TroubledConnection): Item =>
  ({ text: `connection ${c.id} of the plugin ${c.plugin}: ${c.health === 'auth' ? 'the owner has to log it in again' : 'its settings are not complete'}`, integrity: 'principal' });

/** Its source is the hub's name for a sender the owner set up; its kind and summary are the sender's words. */
const outside = (e: OutsideEvent): Item =>
  ({ text: `event ${e.id} from ${EventSourceId.safeParse(e.source).success ? e.source : 'a source'}, received ${when(e.receivedAt)}`, at: e.receivedAt, integrity: 'principal' });

function suggestion(s: Suggestion): Item {
  const w = words(s.text, 140, trustOfWords(false, s.integrity));
  return { text: `suggestion ${s.id}, a prompt for session ${s.sessionId}, ${when(s.createdAt)}: ${w.text}`, at: s.createdAt, integrity: w.integrity };
}

/**
 * Why a session needs the owner, or null: what the tray asks their attention for (web kit/attention.ts), of the same
 * sessions (web decisions/decide.ts, from mission/Mission.tsx): a login is where the owner is already, and a usage check
 * answers itself. What it wants to run is the worker's text: never here; its tool as her status names it (`askedTool`, A-3).
 */
export function waitsForOwner(s: SessionInfo): string | null {
  if (s.role !== 'worker' && s.role !== 'supervisor') return null;
  switch (s.state) {
    case 'awaiting-permission': return asksToChoose(s.pendingPermission) ? CHOOSING : `waits for a permission answer (${askedTool(s.pendingPermission?.tool ?? '')})`;
    case 'limited': return planRefused(s.limitHit?.message) ? 'limited: Claude Code refused its account, for the plan had ended or was unpaid' : 'limited: its account ran out of usage';
    case 'gate':
      if (s.gate === 'trust') return s.otherFolder ? 'asks whether to trust another folder, in its terminal' : 'at a gate: whether to trust its folder';
      return s.gate === 'login' ? 'at a gate: the owner must log in' : s.gate === 'other' ? 'asks something in its terminal' : 'at a gate: a setup screen';
    default: return null;
  }
}

const session = (s: SessionInfo, since: string, nodeName: (id: string) => string): Item =>
  ({ text: `session ${s.id} on ${quote(nodeName(s.nodeId), 60)}, since ${when(since)}, ${waitsForOwner(s)}`, at: since, integrity: 'principal' });

const said = (e: Episode): Item => ({ text: `${when(e.at)}: ${quote(e.text, 270)}`, at: e.at, integrity: e.integrity });

function workstream(w: Workstream): Item {
  const about = words(w.objective, 100, trustOfWords(w.by === 'owner', w.integrity));
  const next = w.next && words(w.next.step, 120, trustOfWords(w.next.by === 'owner', w.next.integrity));
  // A day is checked when it is set (workstreams/rules.ts): no words in it.
  const waits = w.waits && (w.waits.kind === 'date' ? { text: w.waits.what, integrity: 'principal' as const } : words(w.waits.what, 80, trustOfWords(w.waits.by === 'owner', w.waits.integrity)));
  return {
    text: `workstream ${w.id}${w.todo ? `, a to-do of ${w.todo === 'lysica' ? 'yours' : 'the owner\'s'}` : ''}: ${about.text}${next || !w.todo ? `; next: ${next?.text ?? 'not set'}` : ''}${waits ? `; waits for ${WAITS[w.waits!.kind]}: ${waits.text}` : ''}; last change ${when(w.updatedAt)}`,
    at: w.updatedAt, integrity: lowest([about, next, waits].flatMap((x) => (x ? [x.integrity] : []))),
  };
}
const WAITS: Record<WaitsFor['kind'], string> = { person: 'a person', date: 'a date', document: 'a document' };

function decision({ workstream: id, entry: e }: { workstream: number; entry: WorkstreamEntry }): Item {
  const w = words(e.text, 200, trustOfWords(e.source === 'owner', e.integrity));
  return { text: `workstream ${id}, ${e.at.slice(0, 10)}, ${e.source === 'owner' ? 'the owner' : 'you'}: ${w.text}`, at: e.at, integrity: w.integrity };
}

function task(t: TaskInfo, nodeName: (id: string) => string): Item {
  const trust = trustOfWords(t.createdBy === 'human', t.integrity);
  const about = words(t.objective, 120, trust);
  const where = `on ${quote(nodeName(t.nodeId), 60)}${atLeast(trust, 'model') ? ` in ${quote(t.cwd, 80)}` : ''}`;
  const state = t.status === 'suspended' ? 'waits for the owner to say whether it is done' : t.finishedAt ? `${t.status} ${when(t.finishedAt)}` : t.status;
  // Not `updatedAt`: its lease is renewed all the time, and nothing happened.
  return { text: `task ${t.id}, ${state}, ${where}: ${about.text}`, at: t.finishedAt ?? t.checkedAt ?? t.createdAt, integrity: about.integrity };
}

const fact = (f: Fact, max: number): Item => ({
  text: `${quote(f.text, max)} (about ${quote(f.subject, 60)}, kept by ${f.author === 'owner' ? 'the owner' : 'you'} ${f.validFrom.slice(0, 10)})`, at: f.validFrom, integrity: f.integrity,
});
