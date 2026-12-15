// Which session is Lysica in the browser's fleet state (the same rule as the hub's findLysica: the newest supervisor
// named Lysica that has not exited and is not retired, on a computer that is online), what she is doing in words (her status line, on her
// page, her dashboard card and her launcher), which of her replies the owner has already seen (for the launcher's dot),
// and what her drive switch really allows. She is the fleet's one supervisor and the hub keeps her awake (ADR-006). Pure.
import type { FleetEvent, NodeInfo, SessionInfo, SessionState } from '@fleet/protocol';
import type { KeeperStatus } from '../data/index.ts';
import { isNight } from './mood.ts';

export const isLysica = (s: SessionInfo): boolean => s.role === 'supervisor' && s.name === 'Lysica';

export function herSession(sessions: SessionInfo[], nodes: NodeInfo[], retired: readonly string[] = []): SessionInfo | null {
  const online = new Set(nodes.filter((n) => n.online).map((n) => n.id));
  return sessions.filter((s) => isLysica(s) && s.state !== 'exited' && online.has(s.nodeId) && !retired.includes(s.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

/** What the drive switch really allows (it is granted to the API token, which only Lysica holds). */
export const DRIVE_ALL_TITLE = 'When on, Lysica acts on every worker session as if you had granted her drive: '
  + 'prompt, answer permissions, send keys, interrupt, kill, forget and hand off. Never on herself, a login or a usage check, '
  + 'and you typing in a session still wins. Stays on until you turn it off.';

const SEEN = 'fleet.lysica.seen';
export function seenReply(): number {
  try { return Number(localStorage.getItem(SEEN) ?? 0) || 0; } catch { return 0; }
}
export function markSeen(id: number): void {
  try { if (id > seenReply()) localStorage.setItem(SEEN, String(id)); } catch { /* private mode */ }
}

export type Tone = 'ok' | 'busy' | 'speak' | 'listen' | 'warn' | 'rest';

/**
 * What she is doing, in a few words, and its tone. Without a session it says what the keeper is doing: she is always
 * being woken, so "resting" only ever means "on her way" or "waiting for something the owner can fix".
 */
export function herStatus(s: SessionInfo | null, o: { keeper?: KeeperStatus | null; commanding?: boolean; speaking?: boolean; recording?: boolean; hour: number }): { text: string; tone: Tone } {
  if (!s) {
    const k = o.keeper;
    if (k && k.state === 'asleep') return { text: 'Asleep: you put her to sleep', tone: 'rest' };
    if (k && k.state === 'waiting' && k.reason) return { text: `Can't wake yet: ${k.reason}`, tone: 'warn' };
    if (k && !k.enabled) return { text: 'Not kept awake on this hub', tone: 'rest' };
    return { text: 'Waking up', tone: 'busy' };
  }
  if (o.recording) return { text: 'Listening to you', tone: 'listen' };
  if (o.speaking) return { text: 'Speaking', tone: 'speak' };
  switch (s.state) {
    case 'busy': return { text: o.commanding ? 'Commanding the fleet' : 'Thinking', tone: 'busy' };
    case 'spawning': return { text: 'Waking up', tone: 'busy' };
    case 'awaiting-permission': return { text: 'Waiting for your permission', tone: 'warn' };
    case 'gate': return { text: s.gate === 'trust' ? 'Asks to enter her base camp' : 'Needs you in her terminal', tone: 'warn' };
    case 'limited': return { text: 'Out of usage: moving to another account', tone: 'warn' };
    default: return { text: isNight(o.hour) ? 'Keeping watch under the moon' : 'Ready for orders', tone: 'ok' };
  }
}

const ASK = 'Ask her to start work on any of your computers, check on your agents, paint something, or look something up.';

/** The first line of an empty conversation, true to her running session's state: "listening" only when she is. (Her
 *  page shows the conversation only with her session there; asleep or not started, it shows the waking panel.) */
export function emptyLead(state: SessionState): { lead: string; rest: string } {
  switch (state) {
    case 'gate': return { lead: 'She is waiting for you.', rest: 'Once you answer Claude Code\'s screen, she is ready for orders.' };
    case 'awaiting-permission': return { lead: 'She is waiting for your permission.', rest: 'Allow or deny her request and she carries on.' };
    case 'limited': return { lead: 'Her account is out of usage.', rest: 'Fleet moves her to an account with headroom, or she waits for it.' };
    case 'spawning': case 'exited': return { lead: 'She is waking.', rest: 'Fleet starts her; she is ready in a moment.' };
    case 'busy': return { lead: 'She is thinking.', rest: ASK };
    case 'idle': return { lead: 'She is listening.', rest: ASK };
  }
}

/** Whether her earlier conversation has arrived on her page. */
export type HistoryLoad = 'loading' | 'loaded' | 'failed';

/** Her earlier conversation as loaded for one session: tagged with that session, so it is never shown for another. */
export interface History { sid: string; load: HistoryLoad; events: FleetEvent[] }

/** What her page shows for session `sid`: only history loaded for that very session (none, loading, for another). */
const NO_EVENTS: FleetEvent[] = [];

export function historyView(h: History | null, sid: string): { load: HistoryLoad; events: FleetEvent[] } {
  // The same empty list every time, so a view built from it does not change on every render.
  return h?.sid === sid ? { load: h.load, events: h.events } : { load: 'loading', events: NO_EVENTS };
}

/**
 * Where her voice starts for one load of her history (each session, each "Try again"): she speaks only replies after it.
 * Loaded: her last reply in the loaded history, so one that came while it loaded is still spoken and an old one never
 * is; failed: the last reply on the page (nothing tells old from new then); loading: not yet.
 */
export function speechBaseline(load: HistoryLoad, historyLast: number, pageLast: number): number | null {
  if (load === 'loading') return null;
  return load === 'loaded' ? historyLast : pageLast;
}

/** A history request's result, applied only if it was made for the session still shown: one for a session she moved
 *  off (start afresh, a new session) lands nowhere. */
export function settleHistory(h: History | null, sid: string, result: { events: FleetEvent[] } | { failed: true }): History | null {
  if (h?.sid !== sid) return h;
  return 'events' in result ? { sid, load: 'loaded', events: result.events } : { sid, load: 'failed', events: [] };
}

/** The note a thread shows, or none: while her history loads and nothing is there yet it says so (never a confident
 *  "empty"); a failed load is said even above words that came since (earlier ones are missing), with a retry; once
 *  loaded and still empty, her state's line (emptyLead) with a tip only when she is idle. */
export function threadNote(history: HistoryLoad, empty: boolean, state: SessionState): { lead: string; rest: string; tip: boolean; retry: boolean } | null {
  if (history === 'failed') return { lead: 'Her earlier conversation did not load.', rest: 'She still hears you.', tip: false, retry: true };
  if (!empty) return null;
  if (history === 'loading') return { lead: 'Loading her conversation…', rest: '', tip: false, retry: false };
  return { ...emptyLead(state), tip: state === 'idle', retry: false };
}
