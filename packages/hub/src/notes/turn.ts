// Her turn on a note, read off her session's log from the prompt that brought it on (ADR-041): whether it ended or broke off, and what she said of it.
// The log's kinds are Claude Code's hooks and what her computer tells of her claude. Pure.
import { NOTE_OPENING, RESTART_NOTE } from '@fleet/protocol';
import type { LoggedTurn } from '../store/index.ts';

/** `ended`: a turn on it ended. `broke`: none did, and the one there was is over, by an error or with its claude. `said`: the first words such a turn ended with. */
export interface TurnOnNote { ended: boolean; broke: boolean; said: { id: number; at: string; text: string } | null }

/** Fleet has her go on with the turn she was in: after a restart of her computer (cuts/), or on another account (fleet/rotation.ts), whose prompt is no note. */
const goesOn = (prompt: string, by: string | null): boolean => prompt.includes(RESTART_NOTE.begins) || (by === 'system' && !prompt.includes(NOTE_OPENING));

/** `log`: the prompt with the note, and what followed it. */
export function turnOn([took, ...since]: readonly LoggedTurn[]): TurnOnNote {
  // `on`: she is on it. `was`: whether she was before what broke that off. `other`: she was given something else after that, so what has her go on is on that.
  // `alone`: nothing else came that what she says next may answer.
  let on = true, was = true, other = false, alone = true, ended = false, said: TurnOnNote['said'] = null;
  for (const t of since) {
    if (t.prompt !== null) {
      if (goesOn(t.prompt, t.by)) on ||= !other;
      else if (t.prompt !== took.prompt) { alone = false; other ||= !on; } // the same words again: its computer told of it twice
    } else if (t.kind === 'hook.Stop') {
      if (!on) continue; // the end of another turn
      ended = true;
      if (alone && !said && t.text?.trim()) said = { id: t.id, at: t.at, text: t.text };
    } else if (t.kind === 'session.resumed') on = was && !t.fresh; // her computer restarted: what that cut is cuts/'s to have go on, unless the conversation is gone
    else { was = on; on = false; } // an error, or another claude took the place of the one that was on it
  }
  return { ended, broke: !ended && !on, said };
}
