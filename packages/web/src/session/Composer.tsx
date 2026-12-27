// The box under a session's terminal: what the owner tells Claude next. What they wrote stays until it was taken, also across
// pages, and while the session asks something nothing is sent. What was sent and is not known to have arrived is said to be
// just that, and is sent again until it is (data sent.ts). It stays in sight on a phone too, so what the
// terminal's keys need said stands on it (KeysLost.tsx), and what it says is short: it lies over the page. On Lysica's own session it
// tells the hub that they write to her (E-12).
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { NOBODY_KNOWS, NOT_TAKEN, reads, sendFrom, useDraft, useOnItsWay, wsManager, type Sent } from '../data/index.ts';
import { Icon, Kbd, useLost, WhyBack } from '../kit/index.ts';
import { isLysica, useWriting } from '../lysica/index.ts';
import { KeysLost } from './KeysLost.tsx';

/** Longer than a session stands idle before it takes what waits for it. */
const TAKES_MS = 1500;

export function Composer({ s, asks, onGoOn }: { s: SessionInfo; /** Why nothing can be sent now; what is written stays. */ asks: string | null; /** Into the terminal, whose keys were lost. */ onGoOn: () => void }) {
  const [text, setText, , back] = useDraft(s.id);
  useWriting(text, false, isLysica(s));
  /** The words that were sent and typed, and may not be read yet. `queued`: once what the session asks is answered, or as it is done. */
  const [sent, setSent] = useState<{ text: string; queued: boolean } | null>(null);
  /** Those that were last said to wait, and the newest event by then: one after it says that their Enter was never pressed, also once nothing is said of them any more. */
  const waiting = useRef<{ text: string; after: number } | null>(null);
  const undelivered = useSyncExternalStore(wsManager.subscribe, () => wsManager.getState().events.findLast((e) => e.sessionId === s.id && e.kind === 'session.submit.undelivered')?.id ?? 0);
  const taken = (words: string, r: Sent) => {
    if (r.accepted || s.role === 'login' || s.gate === 'login') return; // a login's code is no prompt: nothing ever says it was read
    if (r.queued) waiting.current = { text: words, after: wsManager.getState().events.at(-1)?.id ?? 0 };
    setSent({ text: words, queued: r.queued === true });
  };
  const { sending: busy, looking } = useOnItsWay(s.id, { taken, failed: () => { /* why stands with the words that are back */ } });
  const lost = useLost() !== null;
  const disabled = s.state === 'exited';
  const waits = asks ?? (lost ? 'Fleet is out of reach' : null);
  // Claude reads it in the end, alone or with others that waited, or the session is over: nothing is left to say.
  const read = sent !== null && (disabled || reads(s.lastPrompt ?? '', sent.text));
  useEffect(() => { if (read) setSent(null); }, [read]);
  // Nor once nothing can still wait: it was read among others, or a Stop took it away.
  const waitsNoMore = sent?.queued === true && s.state === 'idle' && !asks;
  useEffect(() => {
    if (!waitsNoMore) return;
    const t = setTimeout(() => setSent(null), TAKES_MS);
    return () => clearTimeout(t);
  }, [waitsNoMore, sent]);
  useEffect(() => { if (waiting.current && reads(s.lastPrompt ?? '', waiting.current.text)) waiting.current = null; }, [s.lastPrompt]);
  useEffect(() => {
    const w = waiting.current;
    if (!w || undelivered <= w.after) return;
    waiting.current = null;
    setSent({ text: w.text, queued: false });
  }, [undelivered]);
  const send = () => {
    if (!text.trim() || busy || waits) return;
    waiting.current = null;
    setSent(null);
    setText(''); // before the answer: leaving the page meanwhile must not bring a sent prompt back as a draft
    void sendFrom(s, text);
  };
  return (
    <div className="composer-wrap">
      {!disabled && <KeysLost session={s.id} onGoOn={onGoOn} />}
      <div className="composer">
        <textarea rows={2} value={text} disabled={disabled} aria-label="Tell Claude what to do next" placeholder={disabled ? 'This session has ended.' : 'Tell Claude what to do next…'} data-testid="composer"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (!e.repeat) send(); } }} />
        <button className="btn btn-primary" disabled={disabled || busy || waits !== null || !text.trim()} title={waits ?? undefined} onClick={send} data-testid="composer-send"><Icon name="send" /> {busy ? 'Sending…' : 'Send'} <Kbd>⌘↵</Kbd></button>
      </div>
      {looking.length > 0 && (
        <div className="muted small" data-testid="composer-looking">
          <span role="status">Fleet keeps trying. {looking.length === 1 ? 'It' : 'Each'} goes in only once:</span>
          <span className="two-lines">{looking.map((x) => `«${x.text}»`).join(' ')}</span>
        </div>
      )}
      {sent && <div className="muted small" role="status" data-testid="composer-sent">{!sent.queued ? NOT_TAKEN : asks ? 'Sent. Claude reads it once you have answered what it asks.' : 'Sent. Claude is working and reads it when it is done.'}</div>}
      {waits && (text.trim() || !sent) && <div className="muted small" role="status" data-testid="composer-waits">{waits}.{text.trim() ? ' What you wrote stays here.' : ''}</div>}
      <WhyBack back={back} unknown={NOBODY_KNOWS} testId="composer-error" />
    </div>
  );
}
