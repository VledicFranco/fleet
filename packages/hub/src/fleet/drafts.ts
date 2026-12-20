// Whose input box may hold a message the owner has not sent. What the hub types by itself (teller.ts) would be pasted
// behind it and go in with it, in the owner's name. From the keys alone nobody can tell what the box holds: Enter sends,
// but it also picks an old message to write again. So any key of the owner's in a session's terminal counts as a message
// begun, until one goes in (the session says so) after the owner's last key was Enter. Wrong, it makes a note late,
// never sends the owner's words. Kept on the hub's file (ADR-016): a release replaces the hub while the half message stays.
import type { EventEmitter } from 'node:events';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import type { FeatureState } from '../store/index.ts';

export const DRAFTS = 'terminal.drafts';
/** `at`: when the last key but one changed this (ms). `entered`: the last key was an Enter that sends. */
export interface Draft { at: number; entered: boolean }
export const readDraft = (v: unknown): Draft => {
  const { at, entered } = v as Draft;
  if (typeof at !== 'number' || typeof entered !== 'boolean') throw new Error('not a draft');
  return { at, entered };
};
/** Nothing said the message went in for this long: the box counts as empty, so she is not left without news for ever. */
const FORGET_MS = 24 * 3600_000;

/** What xterm sends by itself: focus, the mouse, and its answers to the program's questions (position, size, colours). */
const REPORTS = /\u001b\[(?:[IO]|<[\d;]+[Mm]|\??[\d;]*[cnRt])|\u001b[\]P][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
/** Keys that answer a question of Claude Code's and end it, and those that only move in it. Anything else is words. */
const ANSWER = /^(?:\d|\r|\u001b)$/;
const MOVE = /^(?:\u001b(?:\[|O)[A-DZ]|\t)$/;

export class Drafts {
  /** The last character of each session's last key: an Enter after a backslash or an escape is a new line. */
  private readonly last = new Map<string, string>();
  /** Sessions with a permission question on screen that the owner has not answered in the terminal. */
  private readonly asked = new Set<string>();

  constructor(private readonly state: Pick<FeatureState<Draft>, 'get' | 'set' | 'delete'>, bus: EventEmitter, private readonly h: { session(id: string): SessionInfo | undefined; standingBy(): boolean }) {
    bus.on('event', (e: FleetEvent) => { if (e.sessionId && h.session(e.sessionId)?.nodeId === e.nodeId) this.heard(e.sessionId, e); });
    bus.on('session.removed', (id: string) => this.empty(id));
  }

  /** The owner's keys for this session's terminal. At a question they are its answer. Never throws: a key is not lost for it. */
  typed(s: SessionInfo, data: string): void {
    const keys = data.replace(REPORTS, '');
    if (!keys || s.state === 'gate' || this.h.standingBy()) return; // standing by, the key is refused and the file is the new hub's
    if (this.asked.has(s.id)) {
      if (MOVE.test(keys)) return;
      this.asked.delete(s.id);
      if (ANSWER.test(keys)) return;
    }
    const entered = keys.endsWith('\r') && !/[\\\u001b]/.test(keys.at(-2) ?? this.last.get(s.id) ?? '');
    this.last.set(s.id, keys.at(-1)!);
    this.mark(s.id, entered);
  }

  /** Keys that did not reach the session's computer: an Enter among them sent nothing. */
  lost(id: string): void { this.guarded(() => { if (!this.h.standingBy() && this.has(id)) this.mark(id, false); }); }

  has(id: string): boolean { return this.draft(id) !== null; }

  private heard(id: string, e: FleetEvent): void {
    switch (e.kind) {
      case 'hook.PermissionRequest': this.asked.add(id); return;
      case 'hook.PostToolUse': case 'hook.Stop': case 'audit.answer': this.asked.delete(id); return;
      // Claude Code started anew has an empty box; a compaction, in the middle of a conversation, leaves it as it is.
      case 'hook.SessionStart': if (e.data?.source !== 'compact') this.empty(id); return;
      // This one may have been queued long ago, with another half written since: only an Enter after that sends it.
      case 'hook.UserPromptSubmit': this.asked.delete(id); this.guarded(() => { if (this.draft(id)?.entered) this.empty(id); });
    }
  }

  private draft(id: string): Draft | null {
    const d = this.state.get(id);
    return d && Date.now() - d.at < FORGET_MS ? d : null;
  }

  private mark(id: string, entered: boolean): void {
    this.guarded(() => { if (this.draft(id)?.entered !== entered) this.state.set(id, { at: Date.now(), entered }); });
  }

  private empty(id: string): void {
    this.last.delete(id);
    this.asked.delete(id);
    if (!this.h.standingBy()) this.guarded(() => this.state.delete(id));
  }

  private guarded(write: () => void): void {
    try { write(); } catch (e) { console.error('[fleet-hub] could not keep whether a message is half written:', e instanceof Error ? e.message : e); }
  }
}
