// Her one voice and the owner's one microphone on this page, shared by the dock on the canvas and her own panel: she
// never says a thing twice and never talks while the owner does, the microphone is never opened twice, and going from one to
// the other does not cut either off. Her voice stops once neither is on screen, the microphone once its button is not.
import { useEffect, useRef } from 'react';
import { CUT, CUT_ELSEWHERE, errorText, goesBack, lysicaApi, NotKnown, sendPrompt, ui, wsManager, type Sent } from '../data/index.ts';
import { LINE, noAnswer, speechChunks, speechText, STICKER_LINE, unasked, UNHEARD, UNSENT, type ThreadItem } from './chat.ts';
import { herStatus, speechStep, takesOrders, type Spoken } from './her.ts';
import { MAX_RECORDING_MS, Recorder, Speaker } from './voice.ts';

export const speaker = new Speaker((t) => lysicaApi.speech(t));
export const recorder = new Recorder();
recorder.subscribe(() => { if (recorder.recording) speaker.stop(); });

/** A hook for whoever has it on screen. Once nobody does, not even a moment later in the other view, `letGo` runs. */
function shared(letGo: () => void): () => void {
  let holders = 0;
  return () => useEffect(() => {
    holders++;
    return () => { holders--; setTimeout(() => { if (!holders) letGo(); }, 0); };
  }, []);
}
export const useVoice = shared(() => speaker.stop());
/** Without its button on screen nobody could tell that the microphone is open, or shut it. */
export const useMicrophone = shared(() => recorder.cancel());

/** She did not take the owner's words: `title` says what did not happen, its message why. */
export class NotTaken extends Error {
  constructor(readonly title: string, why: string) { super(why); }
}
/** What a toast says of words that did not reach her, and why under it. `line`: they are back in her line, not where they were sent from (the thread). */
export function notReached(e: unknown, line = true): [string, string] {
  if (e instanceof NotTaken) return [e.title, e.message];
  if (e instanceof NotKnown) return [UNHEARD, noAnswer(e.back)];
  const why = errorText(e);
  return [UNSENT, why === CUT && !line ? CUT_ELSEWHERE : why];
}
/** What shut the microphone when the owner did not: its time was over, the browser ended it (unplugged, a call took it), or Space was let go of where this page could not hear it. */
const SHUT = { limit: `The microphone shuts after ${MAX_RECORDING_MS / 1000} seconds`, browser: 'The browser shut the microphone', space: 'The microphone shut, as this page no longer heard whether Space was held' };
export type Shut = keyof typeof SHUT;
/** Under what it had heard by then, in the line. */
export const micShut = (by: Shut): string => `${SHUT[by]}, and nothing was sent. Say or write the rest, then send it.`;
/** The same where no line to her is on screen: what did not happen, and why. */
export const heardWaits = (by: Shut): [string, string] => ['Nothing was sent', `${SHUT[by]}. What it heard waits in the line to her, and shows there once she takes an order.`];
/** The same at her line, where they are back. */
export const whyBack = (e: unknown): string => (e instanceof NotTaken ? `${e.title}. ${e.message}` : errorText(e));

/** Says when she reads words that reached her and wait. Throws when she did not take them, though they were typed. */
export function taken(sid: string, r: Sent): true | 'resent' {
  const asks = wsManager.getState().sessions.find((x) => x.id === sid)?.state === 'awaiting-permission';
  if (r.queued) ui.toast('ok', asks ? 'She will read it once you have answered her' : 'She will read it when she is done');
  else if (!r.accepted) throw new NotTaken('She did not take that up', 'Nothing says she read it. A command for Claude Code (/…) belongs in her terminal.');
  return r.accepted && r.resent ? 'resent' : true;
}

/**
 * Hands her the owner's words. Throws why when she cannot take them (words typed into a question would answer it) or did not. When
 * the reply is lost they are sent again until there is one: until then they are on their way (sent.ts). `resent`: she read them, and the event
 * of hers that shows them has been, or never comes.
 */
export async function tell(sid: string | null, words: string): Promise<true | 'resent'> {
  const s = wsManager.getState().sessions.find((x) => x.id === sid);
  if (!s || !takesOrders(s)) throw new NotTaken('She could not take that', herStatus(s ?? null, { hour: new Date().getHours(), cards: wsManager.getState().cards, fleet: wsManager.getState() }).text);
  // Sent now they would be lost, or come back after the owner has gone on writing.
  if (!wsManager.getState().connected) throw new NotTaken('She was out of reach', 'This page had no connection to Fleet: nothing was sent.');
  speaker.unlock();
  speaker.stop();
  const own = !STICKER_LINE.test(words), r = await sendPrompt(LINE, s.id, words, own);
  const back = goesBack(r);
  if (back && own) throw new Error(back);
  return taken(s.id, r);
}

/**
 * She says each new reply, never one that was already there: `from` is the last of those, taken once for each `key`
 * (her.ts, speechStep), nor one twice where a new `key` begins before it: her conversation can tell late that the hub's log went back. `onNew` runs for a reply as it arrives, spoken or not. One nobody asked for (chat.ts, unasked) does neither:
 * the owner may be in the middle of something else, and what needs them comes as a card.
 */
export function useSaid(items: ThreadItem[], lastId: number, o: { key: string | null; from: number | null; aloud: boolean; onNew: (text: string) => void }): void {
  const spoken = useRef<Spoken | null>(null), said = useRef('');
  useEffect(() => {
    const step = speechStep(spoken.current, o.key, o.from, lastId);
    spoken.current = step.next;
    if (!step.speak) return;
    const reply = items.find((i) => i.id === lastId);
    if (reply?.kind !== 'her' || unasked(items, lastId) || said.current === `${reply.id} ${reply.at}`) return;
    said.current = `${reply.id} ${reply.at}`; // by its time too: such a log gives its number to another
    o.onNew(reply.text);
    if (o.aloud && !recorder.recording) void speaker.say(speechChunks(speechText(reply.text)));
  }, [lastId, o.key, o.from]);
}
