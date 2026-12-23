// The box under a session's terminal: what the owner tells Claude next. What they wrote stays until it was taken, also across
// pages, and while the session asks something nothing is sent. What was sent and is not known to have arrived is said to be
// just that, and comes back only once nothing can come of it any more (data sent.ts). On Lysica's own session it tells the hub that
// they write to her (E-12).
import { useEffect, useState } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { errorText, NotArrived, reads, sendPrompt, useDraft, useOnItsWay } from '../data/index.ts';
import { Icon, Kbd, useLost } from '../kit/index.ts';
import { isLysica, useWriting } from '../lysica/index.ts';

/** What became of the words that were sent, until it is settled. `queued`: once what the session asks is answered, or as it is done. */
const SAID = {
  queued: 'Sent. Claude is working and reads it when it is done.',
  unsure: 'It was typed in, but nothing says Claude took it: look at the terminal before you send it again.',
  cut: 'The session was moving to another account, so this does not count as sent. It is back in the box: send it again once it has moved.',
};
type Sent = { text: string; how: keyof typeof SAID };

export function Composer({ s, asks }: { s: SessionInfo; /** Why nothing can be sent now; what is written stays. */ asks: string | null }) {
  const [text, setText, putBack] = useDraft(s.id);
  useWriting(text, false, isLysica(s));
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  /** Not arrived is said as long as the words stand there (`back`). */
  const failed = (e: unknown) => { if (!(e instanceof NotArrived)) setError(errorText(e)); };
  const { sending: busy, looking, back } = useOnItsWay(s.id, failed);
  const lost = useLost() !== null;
  const disabled = s.state === 'exited';
  const waits = asks ?? (lost ? 'Fleet is out of reach' : null);
  // Claude reads it in the end, alone or with others that waited, or the session is over: nothing is left to say. The claude of a cut one may have read it too, and works on it no more.
  const read = sent !== null && (disabled || (sent.how === 'cut' ? !text.trim() : reads(s.lastPrompt ?? '', sent.text)));
  useEffect(() => { if (read) setSent(null); }, [read]);
  const send = async () => {
    if (!text.trim() || busy || waits) return;
    setError(null);
    setSent(null);
    setText(''); // before the answer: leaving the page meanwhile must not bring a sent prompt back as a draft
    try {
      const r = await sendPrompt(s.id, s.id, text);
      // A login's code is no prompt: nothing ever says it was read.
      if (r.accepted || s.role === 'login' || s.gate === 'login') return;
      if (r.cut) putBack(text);
      setSent({ text, how: r.cut ? 'cut' : r.queued ? 'queued' : 'unsure' });
    } catch (e) {
      putBack(text);
      failed(e);
    }
  };
  return (
    <div className="composer-wrap">
      <div className="composer">
        <textarea rows={2} value={text} disabled={disabled} aria-label="Tell Claude what to do next" placeholder={disabled ? 'This session has ended.' : 'Tell Claude what to do next…'} data-testid="composer"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }} />
        <button className="btn btn-primary" disabled={disabled || busy || waits !== null || !text.trim()} title={waits ?? undefined} onClick={() => void send()} data-testid="composer-send"><Icon name="send" /> {busy ? 'Sending…' : 'Send'} <Kbd>⌘↵</Kbd></button>
      </div>
      {looking.map((words, i) => <div key={i} className="muted small" role="status" data-testid="composer-looking">Fleet looks whether this arrived: «{words}»</div>)}
      {sent && <div className="muted small" role="status" data-testid="composer-sent">{sent.how === 'queued' && asks ? 'Sent. Claude reads it once you have answered what it asks.' : SAID[sent.how]}</div>}
      {waits && (text.trim() || !sent) && <div className="muted small" role="status" data-testid="composer-waits">{waits}.{text.trim() ? ' What you wrote stays here.' : ''}</div>}
      {back && text.trim() && <div className="error" data-testid="composer-error">No answer came back, and nothing says this arrived: it is back in the box.</div>}
      {error && <div className="error" data-testid="composer-error">{error}</div>}
    </div>
  );
}
