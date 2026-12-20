// Whose input box may hold a message the owner has not sent: they typed into the session's terminal and no prompt went in
// since. What the hub types by itself (teller.ts) would otherwise be pasted behind that half message and send both as
// one, in the owner's name. Kept on the hub's file (ADR-016): a release replaces the hub while the half message stays.
import type { EventEmitter } from 'node:events';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import type { FeatureState } from '../store/index.ts';

export const DRAFTS = 'terminal.drafts';

/** Text in what a terminal sent: not the keys that only move or confirm, nor the answers xterm gives by itself. */
export function typesText(data: string): boolean {
  return /\S/.test(data.replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|O.|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|.)/g, '').replace(/[\u0000-\u001f\u007f]/g, ''));
}

export class Drafts {
  constructor(private readonly state: Pick<FeatureState<true>, 'get' | 'set' | 'delete'>, bus: EventEmitter, standingBy: () => boolean) {
    const clear = (id: string | null | undefined) => { if (id && !standingBy() && this.state.get(id)) this.state.delete(id); };
    // A prompt that went in took the box's text with it; a session started again has an empty box.
    bus.on('event', (e: FleetEvent) => { if (e.kind === 'hook.UserPromptSubmit' || e.kind === 'hook.SessionStart') clear(e.sessionId); });
    bus.on('session.removed', clear);
  }

  /** The owner's keys reached this session's terminal. At a question they are its answer, not a message. */
  typed(s: SessionInfo, data: string): void {
    if (s.state !== 'gate' && typesText(data) && !this.state.get(s.id)) this.state.set(s.id, true);
  }

  has(sessionId: string): boolean { return this.state.get(sessionId) === true; }
}
