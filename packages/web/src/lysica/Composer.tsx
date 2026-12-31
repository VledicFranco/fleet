// Talking to Lysica: type (Enter sends, Shift+Enter breaks a line), or press the talk button to speak (again, or let go of
// Space, and what you said is transcribed and sent; a microphone that shuts by itself sends nothing), attach a picture (it goes to her
// studio and she can look at it), or send her a sticker. While she works and nothing is written, the stop button stands in the place of Send and interrupts her
// turn: with words in the line, or being said, the button there sends them.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { errorText, lysicaApi, named, NotKnown, ui, useDraft, useOnItsWay, type LysicaManifest } from '../data/index.ts';
import { composes, giveBack, herLine, Icon, inSight, lineGoes, lineIsThere, leftIn, takesLetters, typing, WhyBack, wordsLost, writeOn, writes } from '../kit/index.ts';
import { ArtImage } from './Avatar.tsx';
import { LINE, noAnswer, STICKER_LINE, UNHEARD, withSaid } from './chat.ts';
import { picture, withPicture } from './picture.ts';
import { useStays } from './stays.ts';
import { heardWaits, micShut, notReached, recorder, taken, useMicrophone, whyBack, type Shut } from './talk.ts';
import { Recorder } from './voice.ts';
import { useWriting } from './writing.ts';

/** What a Space presses: the button the focus is on. Chromium counts one that a click left it on too, as soon as a key goes down there. */
const PRESSED = 'button:focus-visible:enabled, a:focus-visible, summary:focus-visible, [role="button"]:focus-visible';
/** Longer than a slow second tap on Send, whose place it takes. */
const STOP_RESTS_MS = 1000;
/** Under what was said while a picture went up and its owner wrote on: those words wait for the rest. */
const PICTURE_WAITS = 'The picture was still on its way as you said this, and you were writing: nothing was sent. Send it once it is all there.';

/** It takes no press for a moment after it came: the finger that is there meant what stood there before. */
function Stop({ onStop }: { onStop: () => void }) {
  const [on, setOn] = useState(false);
  useEffect(() => { const t = setTimeout(() => setOn(true), STOP_RESTS_MS); return () => clearTimeout(t); }, []);
  return <button className="btn btn-small lys-stop" aria-disabled={!on || undefined} onClick={() => { if (on) onStop(); }} title="Interrupt her (Esc)" aria-label="Stop her" data-testid="lys-stop"><Icon name="stop" /></button>;
}

export function Composer({ away = false, why = null, compact = false, onSend, onStop, busy, disabled, voice, manifest, onError }: {
  /** `onSend` throws why when she did not take the words: they go back into the box. `begun`: when the owner began to say them. `disabled`: she cannot take any now. `away`: nor is she there. `why`: what her page says in the place of a line that takes nothing (LineOff.tsx). */
  /** `compact`: the line stands alone under the canvas: it asks in two words, for whoever looks at the map reads them each time. */
  away?: boolean; why?: ReactNode; compact?: boolean; onSend: (text: string, begun: number) => Promise<void>; onStop: () => void; busy: boolean; disabled: boolean; voice: boolean;
  manifest: LysicaManifest | null; /** What did not happen, and why. */ onError: (what: string, why: string) => void;
}) {
  const [text, setText, putBack, back] = useDraft(LINE), unsure = back.some((b) => b.why === null);
  const failed = (e: unknown) => onError(...notReached(e));
  /** `own`: the owner's words, which come back to the box, with why. A sticker is picked again. */
  const notTaken = (words: string, e: unknown, own: boolean) => { if (own && !(e instanceof NotKnown)) putBack(words, whyBack(e)); failed(e); };
  // What a page before this one sent her and never heard of. Refused, or cut off, the words are back by then.
  useOnItsWay(LINE, { failed, taken: (words, r, sid) => { try { taken(sid, r); } catch (e) { notTaken(words, e, !STICKER_LINE.test(words)); } } });
  // Said for no longer than it is so: the owner sent them again or took them out.
  const said = useRef(false);
  useEffect(() => {
    if (said.current && !unsure) for (const t of ui.get().toasts) if (t.title === UNHEARD && t.body === noAnswer(true)) ui.dismiss(t.id);
    said.current = unsure;
  }, [unsure]);
  // The one microphone (talk.ts).
  const hearing = useSyncExternalStore(recorder.subscribe, recorder.getRecording);
  useMicrophone();
  /** When what is in the box was begun. A draft from before the box was on screen: before anything that is on it. */
  const typed = useRef(0);
  const [transcribing, setTranscribing] = useState(false);
  useWriting(text, hearing || transcribing);
  const [stickers, setStickers] = useState(false);
  /** `waits`: it was sent while its picture still goes up, and goes with that. Whoever writes on takes that back, and sends it again. */
  const { up: uploading, goesWith } = useSyncExternalStore(picture.subscribe, picture.get), waits = uploading && goesWith === text && text !== '';
  const box = useRef<HTMLTextAreaElement>(null);
  // Whoever opened her address before the line was there waits for it (kit/keys.ts).
  useEffect(() => { lineIsThere(); });
  const file = useRef<HTMLInputElement>(null);
  // She can come to a question in the middle of a sentence. The line stays for as long as the owner is in it: without it the
  // rest would be typed at the page, whose keys open and close things. Sent, it comes back, and what is in the way is said (tell).
  const [was, setWas] = useState(disabled);
  const within = () => box.current !== null && document.activeElement === box.current, { kept, keep, left } = useStays(within);
  if (was !== disabled) { setWas(disabled); keep(disabled && within()); }
  const off = disabled && !kept;

  const hand = async (words: string, begun: number, own = true) => {
    if (own) typed.current = begun; // where they are again if she does not take them
    try { await onSend(words, begun); } catch (e) { notTaken(words, e, own); }
  };
  // Who sends once a picture is there does so with what she takes by then, also where another of her tabs is open and this line is not.
  const handNow = useRef(hand);
  handNow.current = hand;
  const send = async () => {
    const words = text.trim();
    if (!words) return;
    if (uploading) { picture.set({ goesWith: text }); return; }
    setText('');
    await hand(words, typed.current);
  };

  /** `by`: what shut the microphone when the owner did not, maybe in the middle of a word. Only they send: it all waits in the line, for the rest to be said or written. */
  const finishVoice = async (blob: Blob, by: Shut | null = null) => {
    if (blob.size < 1200) return; // a tap, not words
    const begun = recorder.since;
    setTranscribing(true);
    try {
      const said = (await lysicaApi.transcribe(blob)).trim();
      if (!said) return;
      // A picture that came since then is none of the owner's writing on, and one still on its way is waited for: what is said is about it.
      const { up, last } = picture.get(), joins = up && by === null;
      let words = said, stays = '';
      setText((now) => {
        const came = last !== null && now === withPicture(text, last), all = withSaid(text, came ? text : now, said);
        words = came ? withPicture(all.words, last).trim() : all.words;
        stays = all.stays;
        return joins && !stays ? words : stays;
      });
      if (by === null && !up) { await hand(words, begun); return; }
      typed.current = begun;
      if (joins && !stays) { picture.set({ goesWith: words }); return; }
      putBack(words, by === null ? PICTURE_WAITS : micShut(by));
      if (by === null) return;
      if (!herLine()) onError(...heardWaits(by)); // no line is drawn while she is not there
    } catch (e) { onError('She did not hear that', errorText(e)); } finally { setTranscribing(false); }
  };

  const toggleMic = async () => {
    if (recorder.recording || recorder.opening) { await finishVoice(await recorder.stop()); return; }
    try { await recorder.start((b, by) => void finishVoice(b, by)); } catch (e) { onError('The microphone did not open', errorText(e)); }
  };

  // A microphone that is open can be shut here, also while the hub has not said yet that there is a voice.
  const canVoice = (voice || hearing) && Recorder.supported();
  // Hold Space (outside a text field) to talk; let go to send, wherever the focus is by then. It opens the microphone only when its button would: not
  // while that is out of sight, under a page that lies over the conversation.
  /** Whose the Space is that is down: held to talk, or theirs until it is let go of, a field's or a button's. */
  const space = useRef<'held' | 'theirs' | null>(null), mic = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!canVoice) return;
    const open = () => recorder.recording || recorder.opening;
    /** Written in a field (or for one that just went), pressed on a button or in a dialog, a space is theirs: it opens no microphone, nor ends what is said. */
    const theirs = (at: EventTarget | null) => typing(at) || wordsLost() || !!ui.get().dialog || !!(at as HTMLElement | null)?.matches(PRESSED);
    /** Let go of where this page did not hear it, in another window or tab: the microphone shuts, and nobody sent what it heard. */
    const lost = () => { if (space.current === 'held' && open()) void recorder.stop().then((b) => finishVoice(b, 'space')); space.current = null; };
    const hidden = () => { if (document.hidden) lost(); };
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      const on = open();
      lost(); // one that goes down again was let go of
      if (theirs(e.target)) { space.current = 'theirs'; return; }
      if (disabled || transcribing || on || e.defaultPrevented || !inSight(mic.current)) return;
      e.preventDefault();
      space.current = 'held';
      void toggleMic();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const whose = space.current, ends = open() && (whose === 'held' || (whose === null && !theirs(e.target)));
      space.current = null;
      if (ends) { e.preventDefault(); void toggleMic(); }
    };
    // What a finger brushes beside the Space it holds is no word.
    const beside = (e: KeyboardEvent) => { if (space.current === 'held' && open() && writes(e) && !typing(e.target)) e.preventDefault(); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('keydown', beside, true);
    window.addEventListener('blur', lost);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('keydown', beside, true);
      window.removeEventListener('blur', lost); document.removeEventListener('visibilitychange', hidden);
    };
  });

  const attach = async (f: File | undefined) => {
    if (!f) return;
    // What is asked about it is written while it goes up. Under a finger not yet: a keyboard would come up.
    if (box.current && !within() && matchMedia('(pointer: fine)').matches) writeOn(box.current, true);
    picture.set({ up: true, goesWith: null });
    try {
      const p = await lysicaApi.upload(f, f.name), field = box.current, writes = within() && !!field?.value, { selectionStart = 0, selectionEnd = 0 } = field ?? {};
      let goes = '';
      flushSync(() => setText((t) => { const all = withPicture(t, p.markdown), sent = t !== '' && picture.get().goesWith === t; goes = sent ? all.trim() : ''; return sent ? '' : all; }));
      picture.set({ last: p.markdown });
      if (goes) { void handNow.current(goes, typed.current); return; }
      // Who went on to write elsewhere meanwhile, or to a dialog, goes on there.
      const on = document.activeElement, to = leftIn();
      if (within() || !(takesLetters(on) || ui.get().dialog || (to !== undefined && to !== field))) field?.focus();
      if (writes) field?.setSelectionRange(selectionStart, selectionEnd); // it comes under the words, and they go on where they were
    } catch (e) { onError(picture.get().goesWith === null ? 'The picture was not added' : 'The picture was not added, and nothing was sent', errorText(e)); } finally { picture.set({ up: false, goesWith: null }); if (file.current) file.current.value = ''; }
  };

  /** The owner is saying it: the button beside the line ends that, as the talk button does. */
  const saying = hearing && !text.trim();

  // While she is not there, what the keeper does stands in the place of a line that takes nothing.
  const none = away && off && !hearing;
  useLayoutEffect(() => (none ? undefined : lineGoes), [none]);
  /** It takes nothing and hears nothing: why stands where the words would. A draft that waits in it stays in sight beside that. */
  const says = off && !hearing && !transcribing ? why : null;
  /** The field gives way to why, unless a draft waits in it. From then what is written has no line (kit/keys.ts, `leftIn`). */
  const gone = says !== null && !text;
  useLayoutEffect(() => { if (gone) lineGoes(); }, [gone]);
  if (none) return null;
  // The talk button is always where her line begins. Where it cannot hear (no voice on the hub; a browser opens the microphone only on https or localhost) it says why.
  const noMic = canVoice ? null : !voice ? 'Talking to her needs GEMINI_API_KEY on the hub.' : window.isSecureContext ? 'This browser cannot record audio.' : 'Voice needs https or localhost: browsers only open the microphone there.';
  return (
    <div className="lys-composer" data-writes>
      {stickers && manifest && (
        <div className="lys-stickerbar" data-testid="lys-stickerbar">
          {[...manifest.stickers, ...(manifest.animated ?? [])].map((s) => (
            <button key={s.file} className="lys-stickerpick" title={s.caption} onClick={() => { setStickers(false); void hand(`[sticker: ${s.id}]`, Date.now(), false); }}>
              <ArtImage manifest={manifest} file={s.file} alt={s.caption} loading="lazy" />
            </button>
          ))}
        </div>
      )}
      <div className={`lys-inputrow${hearing ? ' hearing' : ''}`}>
        {canVoice && (
          <button className={`lys-mic${hearing ? ' on' : ''}${transcribing ? ' busy' : ''}`} onClick={() => void toggleMic()} disabled={(disabled && !hearing) || transcribing}
            ref={mic} aria-label={hearing ? 'Stop and send' : named('Talk to Lysica')} title={hearing ? 'Stop and send (or let go of Space)' : 'Talk (or hold Space)'} data-testid="lys-mic">
            <Icon name="mic" size={19} /><span className="lys-mic-ring" />
          </button>
        )}
        {noMic && <button className="lys-mic" disabled aria-label={noMic} title={noMic} data-testid="lys-mic-off"><Icon name="mic" size={19} /></button>}
        {says}
        <textarea ref={box} value={text} rows={1} hidden={gone} aria-label={named('Tell Lysica what you need')} placeholder={hearing ? 'Listening…' : transcribing ? 'Writing down what you said…' : named(compact ? 'Ask Lysica…' : 'Tell Lysica what you need…')}
          onChange={(e) => { if (!text) typed.current = Date.now(); setText(e.target.value); }} disabled={off} onBlur={left}
          enterKeyHint="send" onKeyDown={(e) => {
            if (composes(e.nativeEvent)) return;
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!e.repeat) void send(); } // held down it is one Enter
            if (e.key === 'Escape') { if (giveBack(box.current)) e.preventDefault(); else if (busy) onStop(); }
          }}
          data-testid="lys-input" />
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden data-testid="lys-picture-field" onChange={(e) => void attach(e.target.files?.[0])} />
        <button className="icon-btn" onClick={() => file.current?.click()} disabled={disabled || uploading} title="Show her a picture" aria-label="Attach a picture"><Icon name={uploading ? 'clock' : 'folder'} /></button>
        {manifest && manifest.stickers.length > 0 && (
          <button className={`icon-btn${stickers ? ' on' : ''}`} onClick={() => setStickers((v) => !v)} title="Send a sticker" aria-label="Stickers" data-testid="lys-stickers"><Icon name="sparkles" /></button>
        )}
        {busy && !text.trim() && !hearing && !transcribing
          ? <Stop onStop={onStop} />
          : <button className="btn btn-primary btn-small lys-send" onClick={() => void (saying ? toggleMic() : send())} disabled={!saying && (disabled || waits || !text.trim())} aria-label="Send" data-testid="lys-send"><Icon name="send" /></button>}
      </div>
      {/* An `.error` by its place alone: it has the room that why words are back has, on a low screen too. */}
      {waits && <div className="error lys-waits" role="status" data-testid="lys-waits">The picture is still on its way: this goes with it.</div>}
      <WhyBack back={back} unknown={`${UNHEARD}. ${noAnswer(true)}`} testId="lys-back" />
    </div>
  );
}
