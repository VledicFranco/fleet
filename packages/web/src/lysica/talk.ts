// Her one voice and the owner's one microphone on this page, shared by the dock on the canvas and her own panel: she
// never says a thing twice and never talks while the owner does, the microphone is never opened twice, and going from one to
// the other does not cut either off. Her voice stops once neither is on screen, the microphone once its button is not.
import { useEffect, useRef } from 'react';
import { lysicaApi, ui, wsManager } from '../data/index.ts';
import { speechChunks, speechText, unasked, type ThreadItem } from './chat.ts';
import { herStatus, speechStep, takesOrders, type Spoken } from './her.ts';
import { Recorder, Speaker } from './voice.ts';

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

/** Hands her the owner's words. False, and said why, when she cannot take them (words typed into a question would answer it) or did not. */
export async function tell(sid: string | null, words: string): Promise<boolean> {
  const s = wsManager.getState().sessions.find((x) => x.id === sid);
  if (!s || !takesOrders(s)) { ui.toast('warn', 'She cannot take an order now', herStatus(s ?? null, { hour: new Date().getHours(), cards: wsManager.getState().cards, accounts: wsManager.getState().accounts }).text); return false; }
  // Sent now they would be lost, or come back after the owner has gone on writing.
  if (!wsManager.getState().connected) { ui.toast('warn', 'She is out of reach', 'This page has no connection to Fleet just now: nothing was sent.'); return false; }
  speaker.unlock();
  speaker.stop();
  const r = await lysicaApi.say(s.id, words);
  if (r.queued) ui.toast('ok', 'She will read it when she is done');
  else if (!r.accepted) ui.toast('warn', 'She did not take that up', 'Nothing says she read it. A command for Claude Code (/…) belongs in her terminal.');
  return r.accepted || r.queued === true;
}

/**
 * She says each new reply, never one that was already there: `from` is the last of those, taken once for each `key`
 * (her.ts, speechStep). `onNew` runs for a reply as it arrives, spoken or not. One nobody asked for (chat.ts, unasked) does neither:
 * the owner may be in the middle of something else, and what needs them comes as a card.
 */
export function useSaid(items: ThreadItem[], lastId: number, o: { key: string | null; from: number | null; aloud: boolean; onNew: (text: string) => void }): void {
  const spoken = useRef<Spoken | null>(null);
  useEffect(() => {
    const step = speechStep(spoken.current, o.key, o.from, lastId);
    spoken.current = step.next;
    if (!step.speak) return;
    const reply = items.find((i) => i.id === lastId);
    if (reply?.kind !== 'her' || unasked(items, lastId)) return;
    o.onNew(reply.text);
    if (o.aloud && !recorder.recording) void speaker.say(speechChunks(speechText(reply.text)));
  }, [lastId, o.key, o.from]);
}
