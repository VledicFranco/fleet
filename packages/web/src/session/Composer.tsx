// The box under a session's terminal: what the owner tells Claude next. What they wrote stays until it was taken, also across
// pages, and while the session asks something nothing is sent. On Lysica's own session it tells the hub that they write to her (E-12).
import { useEffect, useState } from 'react';
import type { RpcResults, SessionInfo } from '@fleet/protocol';
import { errorText, post, useDraft } from '../data/index.ts';
import { Icon, Kbd } from '../kit/index.ts';
import { isLysica, useWriting } from '../lysica/index.ts';

/** What became of the words that were sent, until it is settled. */
const SAID = {
  queued: 'Claude is working and reads it when it is done.',
  unsure: 'It was typed in, but nothing says Claude took it: look at the terminal before you send it again.',
  cut: 'The session was moving to another account, so this does not count as sent. It is back in the box: send it again once it has moved.',
};
type Sent = { text: string; how: keyof typeof SAID };

export function Composer({ s, asks }: { s: SessionInfo; /** Why nothing can be sent now; what is written stays. */ asks: string | null }) {
  const [text, setText, putBack] = useDraft(s.id);
  useWriting(text, false, isLysica(s));
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [busy, setBusy] = useState(false);
  const disabled = s.state === 'exited';
  // Claude reads it in the end, or the session is over: nothing is left to say. The claude of a cut one may have read it too, and works on it no more.
  const read = sent !== null && (disabled || (sent.how === 'cut' ? !text.trim() : s.lastPrompt?.trim() === sent.text.trim()));
  useEffect(() => { if (read) setSent(null); }, [read]);
  const send = async () => {
    if (!text.trim() || busy || asks) return;
    setBusy(true);
    setError(null);
    setSent(null);
    setText(''); // before the answer: leaving the page meanwhile must not bring a sent prompt back as a draft
    try {
      const r = await post<RpcResults['session.submit']>(`/api/sessions/${encodeURIComponent(s.id)}/prompt`, { text });
      // A login's code is no prompt: nothing ever says it was read.
      if (r.accepted || s.role === 'login' || s.gate === 'login') return;
      if (r.cut) setText((t) => (t ? `${text}\n${t}` : text));
      setSent({ text, how: r.cut ? 'cut' : r.queued ? 'queued' : 'unsure' });
    } catch (e) {
      putBack(text, e);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="composer-wrap">
      <div className="composer">
        <textarea rows={2} value={text} disabled={disabled} aria-label="Tell Claude what to do next" placeholder={disabled ? 'This session has ended.' : 'Tell Claude what to do next…'} data-testid="composer"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }} />
        <button className="btn btn-primary" disabled={disabled || busy || asks !== null || !text.trim()} title={asks ?? undefined} onClick={() => void send()} data-testid="composer-send"><Icon name="send" /> {busy ? 'Sending…' : 'Send'} <Kbd>⌘↵</Kbd></button>
      </div>
      {asks && <div className="muted small" role="status" data-testid="composer-waits">{asks}.{text.trim() ? ' What you wrote stays here.' : ''}</div>}
      {sent && !asks && <div className="muted small" role="status" data-testid="composer-sent">{SAID[sent.how]}</div>}
      {error && <div className="error" data-testid="composer-error">{error}</div>}
    </div>
  );
}
