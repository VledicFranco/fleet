// Talking to Lysica from the canvas (UX.md rule 10): one line at its foot, by voice or typed, and her answer over it,
// without leaving what the owner is looking at. Her portrait says how she is and opens the whole conversation. While
// she cannot take an order it says why, with the one button that helps.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { errorText, lysicaApi, notCounted, stillAsked, ui, useCommander, useLocal, useOnItsWay } from '../data/index.ts';
import { asksItsFolder, burst, Icon, lens, navigate, TrustButton, useFleet, YES_MS } from '../kit/index.ts';
import { Portrait } from './Avatar.tsx';
import { lastReplyId, LINE, plainText, threadFrom } from './chat.ts';
import { Composer } from './Composer.tsx';
import { canWake, herStatus, lineOff, markSeen, newestReply, seenAtMost, seenReply, takesOrders } from './her.ts';
import { LineOff } from './LineOff.tsx';
import { recorder, speaker, tell, useSaid, useVoice } from './talk.ts';
import { useLysica, useManifest } from './useLysica.ts';

export function Dock({ lost }: { lost: boolean }) {
  const fleet = useFleet();
  const manifest = useManifest();
  const { s, status } = useLysica();
  const { name } = useCommander();
  const [voiceOn] = useLocal('lysica.voice', true);
  /** Her answer over the line, and since when it has stood there. */
  const [shown, setShown] = useState<{ id: number; at: number; text: string } | null>(null);
  /** The words on their way to her, and the answer of hers they answer: they stand in its place, and it comes back when she did not take them. */
  const [asked, setAsked] = useState<{ text: string; about: typeof shown } | null>(null);
  const { looking } = useOnItsWay(LINE);
  const [busy, setBusy] = useState(false);
  const speaking = useSyncExternalStore(speaker.subscribe, speaker.getSpeaking);
  const recording = useSyncExternalStore(recorder.subscribe, recorder.getRecording);
  useVoice();
  const sid = s?.id ?? null;
  const items = useMemo(() => threadFrom(fleet.events.filter((e) => e.sessionId === sid)), [fleet.events, sid]);
  const lastId = lastReplyId(items);
  useSaid(items, lastId, {
    key: sid && fleet.loaded ? `dock:${sid}:${fleet.back?.times ?? 0}` : null, from: lastId, aloud: voiceOn && !!status?.gemini,
    onNew: (text) => { setShown({ id: lastId, at: Date.now(), text }); setAsked(null); if (/\b(done|finished|shipped|listo|terminad)/i.test(text)) burst(); },
  });
  useEffect(() => { setShown(null); setAsked(null); }, [sid]);

  const st = herStatus(s, { keeper: status?.keeper ?? null, lost, speaking, recording, hour: new Date().getHours(), cards: fleet.cards, fleet });
  const working = s?.state === 'busy' || s?.state === 'spawning';
  const asleep = !s && status?.keeper.state === 'asleep';
  const stuck = !s && status?.keeper.state === 'waiting';
  const canTalk = !!s && !lost && takesOrders(s);
  // What she waits for is answered in her terminal: all that stands in the place of the line leads there.
  const off = recording ? null : lineOff(s, lost, fleet), leads = s && off?.terminal ? off.why : null;
  const last = newestReply(items.findLast((i) => i.kind === 'her') ?? null, status, sid);
  useEffect(() => { if (last) seenAtMost(last.id); }, [last?.id]);
  const unread = last !== null && last.id > seenReply() && shown?.id !== last.id;
  const plain = (text: string) => plainText(text, (id) => [...(manifest?.stickers ?? []), ...(manifest?.animated ?? [])].find((x) => x.id === id)?.caption ?? id);
  const wake = () => { setBusy(true); void lysicaApi.wake().then(() => burst(), (e) => ui.toast('err', 'She could not be woken', errorText(e))).finally(() => setBusy(false)); };
  const open = () => { if (last) markSeen(last.id); navigate('/lysica'); };
  const read = (answer: typeof shown) => { if (answer) markSeen(answer.id); setShown((now) => (now === answer ? null : now)); };
  const say = async (text: string, begun: number) => {
    // What is answered was read. One that came while the owner was already speaking or writing was not: it stays.
    const about = shown && shown.at <= begun ? shown : null;
    setAsked({ text, about });
    try { const told = await tell(sid, text); read(about); if (told === 'resent') setAsked(null); } catch (e) { setAsked(null); throw e; }
  };
  const dismiss = () => { read(shown); speaker.stop(); };
  const over = shown !== asked?.about ? shown : null;
  // Those of a page before this one too, while it is not known whether she has them.
  const going = asked?.text ?? looking.at(-1)?.text;

  return (
    <section className={`lys lys-dock tone-${st.tone}`} data-testid="lys-dock" data-state={s?.state ?? 'asleep'} aria-label={name} onPointerDown={() => speaker.unlock()}>
      {over && (
        <div className="lys-said" data-testid="lys-dock-last" aria-live="polite">
          <button className="lys-said-text" onClick={open} title="Open the conversation">{plain(over.text)}</button>
          {speaking && <button className="icon-btn" onClick={() => speaker.stop()} aria-label="Stop her voice" title="Hush" data-testid="lys-hush"><Icon name="stop" size={15} /></button>}
          <button className="icon-btn" onClick={dismiss} aria-label="Close her reply" title="Close" data-testid="lys-dock-dismiss"><Icon name="x" size={15} /></button>
        </div>
      )}
      {!over && going && <div className="lys-said lys-asked"><i className="lys-spinner" aria-hidden="true" /><span className="ellipsis">{going}</span></div>}
      <div ref={lens} className="lys-dock-row">
        <button className={`lys-dock-face tone-${st.tone}`} onClick={open} title={last ? plain(last.text).slice(0, 300) : 'Open the conversation'} aria-label={`${name}: ${st.text}. Open the conversation`} data-testid="lys-dock-open">
          <Portrait manifest={manifest} size={42} mood={st.tone === 'busy' ? 'thinking' : 'happy'} />{unread && <i className="lys-orb-dot" data-testid="lys-unread" />}
        </button>
        <span className={(canTalk && !recording) || leads !== null ? 'sr' : `lys-dock-status${stuck ? ' whole' : ''}`} role="status" data-testid="lys-dock-status">{st.text}</span>
        {leads !== null && <LineOff why={leads} terminal={s!.id} />}
        {s && asksItsFolder(s) && <TrustButton key={s.id} answers={`let her into ${s.cwd}`} className="btn btn-primary btn-small" disabled={busy || lost} title={`Her base camp: ${s.cwd}`} yes={() => lysicaApi.trust(s.id).then(() => burst())} failed={(e) => notCounted(e, stillAsked.trust(s), YES_MS)} data-testid="lys-dock-trust"><Icon name="shield" size={14} /> Let her in</TrustButton>}
        {(asleep || (stuck && canWake(fleet.nodes, fleet.accounts))) && <button className="btn btn-primary btn-small" disabled={busy || lost} title={status?.keeper.lastError ?? undefined} onClick={wake} data-testid="lys-dock-wake"><Icon name="sparkles" size={14} /> {asleep ? 'Wake her' : 'Try now'}</button>}
        {/* Whoever is speaking or writing to her ends it here, also when she has come to a question, is started again or the hub is gone meanwhile (Composer.tsx). */}
        <Composer compact onSend={say} onStop={() => { if (s) void lysicaApi.interrupt(s.id).catch((e) => ui.toast('err', 'She was not stopped', errorText(e))); }} busy={working} disabled={!canTalk} voice={!!status?.gemini} manifest={manifest} onError={(what, why) => ui.toast('err', what, why)} />
      </div>
    </section>
  );
}
