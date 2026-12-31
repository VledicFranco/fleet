// The box under a session's terminal: what the owner tells Claude next. What they wrote, and the pictures beside it (Pictures.tsx), stay until they were taken, also across
// pages, and while the session asks something nothing is sent. What was sent and is not known to have arrived is said to be
// just that, and is sent again until it is (data sent.ts). It stays in sight on a phone too (but under a browser: browser.css), so what the
// terminal's keys need said stands on it (KeysLost.tsx), and what it says is short: it lies over the page. On Lysica's own session it
// tells the hub that they write to her (E-12).
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { PICTURES_OLD_NODE } from '@fleet/protocol/browser';
import { isStuck, NOBODY_KNOWS, NOT_TAKEN, readsIt, saidOf, sendFrom, trayOf, useDraft, useOnItsWay, useTray, wsManager, type Attached, type Counted, type Sent, type Tray } from '../data/index.ts';
import { Icon, Kbd, lineGoes, StillBox, useLost, WhyBack } from '../kit/index.ts';
import { isLysica, useWriting } from '../lysica/index.ts';
import { KeysLost } from './KeysLost.tsx';
import { PictureButton, PictureRow, usePictures } from './Pictures.tsx';

/** An image that takes longer to get to its computer is said to. */
const SLOW_MS = 600;
/** Longer than a session stands idle before it takes what waits for it. */
const TAKES_MS = 1500;

/** A message that was sent and typed, and how it stood as it was sent (data sent.ts). */
interface Told extends Counted { session: string; text: string; pictures: readonly Attached[] }

/** Why the message waits for its pictures, and what helps; null: it does not. `takes`: more can be added; else (the session ended) those that are stuck can only be taken out. */
function whyHeld({ pictures }: Tray, takes: boolean): string | null {
  const stuck = pictures.filter(isStuck), lost = stuck.filter((p) => p.lost).length;
  if (!takes) return !stuck.length ? null : stuck.length === 1 ? 'Remove that image' : 'Remove those images';
  if (pictures.some((p) => !p.id && !isStuck(p))) return 'The images are still on their way to its computer';
  if (stuck.some((p) => p.again)) return 'Remove the image that was not taken, or try it again';
  if (lost) return lost === 1 ? 'Add that image again, or remove it' : 'Add those images again, or remove them';
  return stuck.length ? 'Remove the image that was not taken' : null;
}

export function Composer({ s, asks, onGoOn }: { s: SessionInfo; /** Why nothing can be sent now; what is written stays. */ asks: string | null; /** Into the terminal, whose keys were lost. */ onGoOn: () => void }) {
  const [text, setText, , back] = useDraft(s.id);
  useWriting(text, false, isLysica(s));
  /** The words that were sent and typed, and may not be read yet. `queued`: once what the session asks is answered, or as it is done. */
  const [sent, setSent] = useState<(Told & { queued: boolean }) | null>(null);
  /** Those that were last said to wait: an event that comes now says that their Enter was never pressed, also once nothing is said of them any more. */
  const waiting = useRef<Told | null>(null);
  const undelivered = useSyncExternalStore(wsManager.subscribe, () => wsManager.getState().events.findLast((e) => e.sessionId === s.id && e.kind === 'session.submit.undelivered')?.id ?? 0);
  const taken = (text: string, r: Sent, session: string, pictures: readonly Attached[]) => {
    if (r.accepted || s.role === 'login' || s.gate === 'login') return; // a login's code is no prompt: nothing ever says it was read
    const it: Told = { session, text, pictures, after: r.after, had: r.had, ahead: r.ahead };
    if (r.queued) waiting.current = it;
    setSent({ ...it, queued: r.queued === true });
  };
  const { sending: busy, looking } = useOnItsWay(s.id, { taken, failed: () => { /* why stands with the words that are back */ } });
  const lost = useLost() !== null;
  const disabled = s.state === 'exited';
  // It takes no more words from here on, or is gone (an empty one goes with its session): what is being written then is no shortcut (kit/keys.ts).
  useLayoutEffect(() => { if (disabled) lineGoes(); }, [disabled]);
  useLayoutEffect(() => lineGoes, []);
  const waits = asks ?? (lost ? 'Fleet is out of reach' : null);
  // Claude reads it in the end, alone or with others that waited, or the session is over: nothing is left to say.
  const read = useSyncExternalStore(wsManager.subscribe, () => sent !== null && (disabled || readsIt(s.lastPrompt ?? '', sent)));
  useEffect(() => { if (read) setSent(null); }, [read]);
  // Nor once nothing can still wait: it was read among others, or a Stop took it away.
  const waitsNoMore = sent?.queued === true && s.state === 'idle' && !asks;
  useEffect(() => {
    if (!waitsNoMore) return;
    const t = setTimeout(() => setSent(null), TAKES_MS);
    return () => clearTimeout(t);
  }, [waitsNoMore, sent]);
  useEffect(() => { if (waiting.current && readsIt(s.lastPrompt ?? '', waiting.current)) waiting.current = null; });
  useEffect(() => {
    const w = waiting.current;
    if (!w || undelivered <= (w.after ?? 0)) return;
    waiting.current = null;
    setSent({ ...w, queued: false });
  }, [undelivered]);
  // Pictures (ADR-044): a worker's alone. One that is still on its way to the session's computer, or did not get there, holds the message back.
  const box = useRef<HTMLTextAreaElement>(null), entered = useRef(false), tray = trayOf(s.id), now = useTray(s.id), takes = s.role === 'worker' && !disabled;
  const refused = useSyncExternalStore(wsManager.subscribe, () => { const n = wsManager.getState().nodes.find((x) => x.id === s.nodeId); return n?.online && !n.pictures ? PICTURES_OLD_NODE : null; });
  /** The words have the keys again, where they were left, or at their end where nobody was in them yet. Under a finger they keep them if they have them (Pictures.tsx), and get none: a phone's keyboard would come up. */
  const goOn = () => {
    const words = box.current, first = !entered.current;
    if (!words || !matchMedia('(pointer: fine)').matches) return;
    words.focus();
    if (first) words.setSelectionRange(words.value.length, words.value.length);
  };
  const pictures = usePictures(tray, takes, refused, goOn), going = now.pictures.some((p) => !p.id && !isStuck(p)), holds = whyHeld(now, takes);
  // Said under the box; one that gets there at once says nothing, or the box would go up and down with each.
  const [slow, setSlow] = useState(false);
  useEffect(() => { setSlow(false); if (!going) return; const t = setTimeout(() => setSlow(true), SLOW_MS); return () => clearTimeout(t); }, [going]);
  const nothing = !text.trim() && !now.pictures.length;
  const send = () => {
    if (nothing || busy || waits || holds) return;
    waiting.current = null;
    setSent(null);
    setText(''); // before the answer: leaving the page meanwhile must not bring a sent prompt back as a draft
    void sendFrom(s, text, tray.take());
  };
  return (
    <div className="composer-wrap" {...pictures.drop}>
      {!disabled && <KeysLost session={s.id} onGoOn={onGoOn} />}
      <StillBox className="composer" data-over={pictures.over || undefined}>
        {(takes || now.pictures.length > 0) && <PictureRow tray={tray} now={now} takes={takes} onPressed={goOn} />}
        {takes && <PictureButton add={pictures.add} refuse={refused ? pictures.refuse : null} />}
        <textarea ref={box} rows={2} value={text} disabled={disabled} aria-label="Tell Claude what to do next" placeholder={disabled ? 'This session has ended.' : 'Tell Claude what to do next…'} data-testid="composer"
          onChange={(e) => setText(e.target.value)} onFocus={() => { entered.current = true; }} onPaste={pictures.onPaste}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (!e.repeat) send(); } }} />
        <button className="btn btn-primary" disabled={disabled || busy || waits !== null || holds !== null || nothing} title={waits ?? holds ?? undefined} onClick={send} data-testid="composer-send"><Icon name="send" /> <span className="composer-word">{busy ? 'Sending…' : 'Send'}</span> <Kbd>⌘↵</Kbd></button>
      </StillBox>
      {looking.length > 0 && (
        <div className="muted small" data-testid="composer-looking">
          <span role="status">Fleet keeps trying. {looking.length === 1 ? 'It' : 'Each'} goes in only once:</span>
          <span className="two-lines">{looking.map(saidOf).join(' ')}</span>
        </div>
      )}
      {sent && <div className="muted small" role="status" data-testid="composer-sent">{!sent.queued ? NOT_TAKEN : asks ? 'Sent. Claude reads it once you have answered what it asks.' : 'Sent. Claude is working and reads it when it is done.'}</div>}
      {waits && (!nothing || !sent) && <div className="muted small" role="status" data-testid="composer-waits">{waits}.{nothing ? '' : text.trim() ? ' What you wrote stays here.' : ' Your images stay here.'}</div>}
      {!waits && holds && (slow || !going || !takes) && <div className="muted small" role="status" data-testid="composer-holds">{holds}.</div>}
      <WhyBack back={back} unknown={NOBODY_KNOWS} testId="composer-error" />
    </div>
  );
}
