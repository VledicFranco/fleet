// Whose input box may hold a message the owner has not sent. What the hub types by itself (teller.ts) would be pasted
// behind it and go in with it, in the owner's name. From the keys alone nobody can tell what the box holds: Enter sends,
// but it also picks an old message to write again. So any key of the owner's in a session's terminal counts as a message
// begun, until one goes in (the session says so) that the owner's last key, an Enter, can have sent, or that the hub typed
// after it: whatever stood there went in with it. A wrong guess is meant to make a note late, not to send the owner's
// words. Kept on the hub's file (ADR-016): a release replaces the hub while the half message stays.
import type { EventEmitter } from 'node:events';
import type { FleetEvent, RpcResults, SessionInfo } from '@fleet/protocol';
import type { FeatureState } from '../store/index.ts';

export const DRAFTS = 'terminal.drafts';
/** `at`: when this was written (ms). `sends`: a prompt that goes in before then was sent by the last key, an Enter; 0: it was none. */
export interface Draft { at: number; sends: number }
export const readDraft = (v: unknown): Draft => {
  const { at, sends } = v as Draft;
  if (typeof at !== 'number' || typeof sends !== 'number') throw new Error('not a draft');
  return { at, sends };
};
/** Nothing said the message went in for this long: the box counts as empty, so she is not left without news for ever. */
const FORGET_MS = 24 * 3600_000;
/** Idle, she takes a prompt at once: one that goes in later than this is not the Enter's (a background agent's report is one too). */
const AT_ONCE_MS = 10_000;

/** What xterm sends by itself: focus, the mouse, and its answers to the program's questions (position, size, modes, colours). */
const REPORTS = /\u001b\[(?:[IO]|<[\d;]+[Mm]|[?>]?[\d;]*(?:[cnRt]|\$y))|\u001b[\]P][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
/** Keys that answer a question of Claude Code's and end it, and those that only move in it. Anything else is words. */
const ANSWER = /^(?:\d|\r|\u001b)$/;
const MOVE = /^(?:\u001b(?:\[|O)[A-DZ]|\t)$/;

export class Drafts {
  /** Sessions whose last key was a backslash: an Enter next is a new line. */
  private readonly backslash = new Set<string>();
  /** Whether a permission question waits for its answer; not known yet, the session's state says it (asked of the hub before this one). */
  private readonly asked = new Map<string, boolean>();
  /** How many times the owner's keys came, for `sending`. */
  private readonly keys = new Map<string, number>();

  constructor(private readonly state: Pick<FeatureState<Draft>, 'get' | 'set' | 'delete'>, bus: EventEmitter, private readonly h: { session(id: string): SessionInfo | undefined; standingBy(): boolean }) {
    bus.on('event', (e: FleetEvent) => { if (e.sessionId && h.session(e.sessionId)?.nodeId === e.nodeId) this.heard(e.sessionId, e); });
    bus.on('session.removed', (id: string) => { this.empty(id); this.asked.delete(id); this.keys.delete(id); });
  }

  /** The owner's keys for this session's terminal. At a question they are its answer. Never throws: a key is not lost for it. */
  typed(s: SessionInfo, data: string): void {
    const keys = data.replace(REPORTS, '');
    if (!keys || s.state === 'gate' || this.h.standingBy()) return; // standing by, the key is refused and the file is the new hub's
    this.keys.set(s.id, (this.keys.get(s.id) ?? 0) + 1);
    if (this.asked.get(s.id) ?? s.state === 'awaiting-permission') {
      if (MOVE.test(keys)) return;
      this.asked.set(s.id, false);
      if (ANSWER.test(keys)) return;
    }
    // After a backslash, or with Alt (an escape in the same message), Enter is a new line.
    const enter = keys.endsWith('\r') && !/[\\\u001b]\r$/.test((this.backslash.has(s.id) ? '\\' : '') + keys);
    if (keys.endsWith('\\')) this.backslash.add(s.id); else this.backslash.delete(s.id);
    this.mark(s.id, enter ? Date.now() + (s.state === 'idle' ? AT_ONCE_MS : FORGET_MS) : 0); // at work, she takes it when she is done
  }

  /** Keys that did not reach the session's computer: an Enter among them sent nothing. */
  lost(id: string): void { this.guarded(() => { if (!this.h.standingBy() && this.has(id)) this.mark(id, 0); }); }

  /**
   * The hub types a prompt into this session. Call what this returns with the answer. It went in: no key since, the box is empty. It waits: what stood in
   * the box was sent with it, and is gone once a prompt goes in; where a question stands open its own Enter waits for that (the node's submit), and the
   * box holds it until then. Keys since then say more than that.
   */
  sending(id: string): (r: RpcResults['session.submit']) => void {
    const before = this.keys.get(id);
    return (r) => {
      const untouched = this.keys.get(id) === before;
      if (r.accepted) { if (untouched) this.empty(id); return; }
      const asked = this.asked.get(id) || this.h.session(id)?.state === 'awaiting-permission';
      if (r.queued && !this.h.standingBy() && (this.has(id) ? untouched : asked)) this.mark(id, Date.now() + FORGET_MS);
    };
  }

  has(id: string): boolean { return this.draft(id) !== null; }

  private heard(id: string, e: FleetEvent): void {
    switch (e.kind) {
      case 'hook.PermissionRequest': this.asked.set(id, true); return;
      case 'hook.PostToolUse': case 'hook.PostToolUseFailure': case 'hook.Stop': case 'audit.answer': this.asked.set(id, false); return;
      // Claude Code started anew has an empty box; a compaction, in the middle of a conversation, leaves it as it is.
      case 'hook.SessionStart': if (e.data?.source !== 'compact') { this.asked.set(id, false); this.empty(id); } return;
      // This one may have been queued long ago, with another half written since: then the last key was no Enter.
      case 'hook.UserPromptSubmit': this.asked.set(id, false); this.guarded(() => { if (Date.now() < (this.draft(id)?.sends ?? 0)) this.empty(id); });
    }
  }

  private draft(id: string): Draft | null {
    const d = this.state.get(id);
    return d && Date.now() - d.at < FORGET_MS ? d : null;
  }

  private mark(id: string, sends: number): void {
    this.guarded(() => { if (this.draft(id)?.sends !== sends) this.state.set(id, { at: Date.now(), sends }); });
  }

  private empty(id: string): void {
    this.backslash.delete(id);
    if (!this.h.standingBy()) this.guarded(() => this.state.delete(id));
  }

  private guarded(write: () => void): void {
    try { write(); } catch (e) { console.error('[fleet-hub] could not keep whether a message is half written:', e instanceof Error ? e.message : e); }
  }
}
