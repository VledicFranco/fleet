// Whose input box may hold a message the owner has not sent, followed from the keys they type in the session's terminal:
// text fills the box, Enter empties it (sent, or queued while she works). What the hub types by itself (teller.ts) would
// otherwise be pasted behind that half message and go in with it, in the owner's name. Kept on the hub's file (ADR-016):
// a release replaces the hub while the half message stays.
import type { EventEmitter } from 'node:events';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import type { FeatureState } from '../store/index.ts';

export const DRAFTS = 'terminal.drafts';
/** `at`: when text last began to fill the box (ms). */
export interface Draft { at: number }
export const readDraft = (v: unknown): Draft => {
  const at = (v as Draft | null)?.at;
  if (typeof at !== 'number') throw new Error('not a draft');
  return { at };
};
/** A box left half full this long counts as empty: keys the hub misread must not keep her from hearing for ever. */
const FORGET_MS = 24 * 3600_000;

/** One thing a terminal sends: a paste, an escape sequence (a key, or xterm's own answer), or a character. */
const TOKEN = /\u001b\[200~([^]*?)\u001b\[201~|\u001b\[[0-?]*[ -/]*[@-~]|\u001bO[^]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[^]|[^]/gu;
/** Keys that put text in an empty box: up and Ctrl-P (history), Ctrl-R (its search), right and Tab (a suggestion), Ctrl-Y (yank). */
const FILLS = new Set(['\u001b[A', '\u001bOA', '\u0010', '\u0012', '\u001b[C', '\u001bOC', '\t', '\u0019']);

/**
 * Whether the box holds text after these keys. Enter empties it, but not after a backslash nor with Alt (a new line).
 * Deleting is not followed: a box the owner emptied by hand counts as full until the next Enter.
 */
export function boxAfter(data: string, box: { full: boolean; backslash: boolean }): { full: boolean; backslash: boolean } {
  let { full, backslash } = box;
  for (const [token, pasted] of data.matchAll(TOKEN)) {
    if (token === '\r') { if (!backslash) full = false; } else if (pasted !== undefined ? /\S/.test(pasted) : FILLS.has(token) || /^[^\s\p{Cc}]$/u.test(token)) full = true;
    backslash = token === '\\';
  }
  return { full, backslash };
}

export class Drafts {
  /** Sessions whose last key was a backslash: an Enter next is a new line. */
  private readonly backslash = new Set<string>();

  constructor(private readonly state: Pick<FeatureState<Draft>, 'get' | 'set' | 'delete'>, bus: EventEmitter, private readonly h: { session(id: string): SessionInfo | undefined; standingBy(): boolean }) {
    // Claude Code started anew has an empty box; a compaction, in the middle of a conversation, leaves it as it is. A
    // prompt that went in says nothing: it may have been queued long before what stands in the box now.
    bus.on('event', (e: FleetEvent) => {
      if (e.kind === 'hook.SessionStart' && e.sessionId && e.data?.source !== 'compact' && h.session(e.sessionId)?.nodeId === e.nodeId) this.empty(e.sessionId);
    });
    bus.on('session.removed', (id: string) => this.empty(id));
  }

  /** The owner's keys for this session's terminal. At a question they are its answer. Never throws: a key is not lost for it. */
  typed(s: SessionInfo, data: string): void {
    if (s.state === 'gate' || s.state === 'awaiting-permission') return;
    this.guarded(() => {
      const full = this.has(s.id);
      const box = boxAfter(data, { full, backslash: this.backslash.has(s.id) });
      if (box.backslash) this.backslash.add(s.id); else this.backslash.delete(s.id);
      if (box.full && !full) this.state.set(s.id, { at: Date.now() });
      else if (!box.full && full) this.state.delete(s.id);
    });
  }

  has(sessionId: string): boolean {
    const d = this.state.get(sessionId);
    return d !== null && Date.now() - d.at < FORGET_MS;
  }

  private empty(id: string): void {
    this.backslash.delete(id);
    if (!this.h.standingBy()) this.guarded(() => this.state.delete(id)); // standing by, the file is the new hub's
  }

  private guarded(write: () => void): void {
    try { write(); } catch (e) { console.error('[fleet-hub] could not keep whether a message is half written:', e instanceof Error ? e.message : e); }
  }
}
