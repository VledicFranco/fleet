// Claude's last answer beside the session's terminal, set as words, and what it was told last.
import { useEffect, useRef, useState } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { picturesText, withoutPictures } from '@fleet/protocol/browser';
import { Rich } from '../lysica/index.ts';

export function LastAnswer({ s }: { s: SessionInfo }) {
  return (
    <div className={`card session-answer${s.lastMessage || s.lastPrompt ? '' : ' none'}`}>
      <h3>Last answer</h3>
      <div className="last-message-full rich" data-testid="session-last-message">{s.lastMessage ? <Rich text={s.lastMessage} manifest={null} /> : null}</div>
      {!s.lastMessage && <div className="muted small">Nothing yet.</div>}
      {s.lastPrompt && <LastPrompt key={s.lastPrompt} text={s.lastPrompt} />}
    </div>
  );
}

/**
 * Word for word and nobody's: its computer reports the words, never who sent them, and words can claim any sender (a note of
 * Fleet's too). A long one is two lines, and a tap opens it: the owner reads the answer, seldom what they asked. Only what is
 * cut takes a tap, by its measure: how much two lines hold is the column's width.
 */
function LastPrompt({ text }: { text: string }) {
  const { pictures, words: said } = withoutPictures(text);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const short = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const e = short.current;
    if (!e) return; // opened, it stays what it is until it is closed
    const watch = new ResizeObserver(() => setCut(e.scrollHeight > e.clientHeight + 1)); // told at once, and whenever its width changes
    watch.observe(e);
    return () => watch.disconnect();
  }, [open, cut]);
  const words = <span ref={open ? null : short} className={open ? '' : 'two-lines'} data-testid="session-last-prompt-words">Last prompt: {pictures > 0 && `${picturesText(pictures)}${said && ' · '}`}{said}</span>;
  if (!cut && !open) return <div className="muted small last-prompt" data-testid="session-last-prompt">{words}</div>;
  return <button type="button" className="muted small last-prompt" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="session-last-prompt">{words}</button>;
}
