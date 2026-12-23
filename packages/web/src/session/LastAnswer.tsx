// Claude's last answer beside the session's terminal, set as words, and what it was told last.
import { useState } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { Rich } from '../lysica/index.ts';

export function LastAnswer({ s }: { s: SessionInfo }) {
  return (
    <div className={`card session-answer${s.lastMessage || s.lastPrompt ? '' : ' none'}`}>
      <h3>Last answer</h3>
      <div className="last-message-full rich" data-testid="session-last-message">{s.lastMessage ? <Rich text={s.lastMessage} manifest={null} /> : null}</div>
      {!s.lastMessage && <div className="muted small">Nothing yet.</div>}
      {s.lastPrompt && <LastPrompt text={s.lastPrompt} />}
    </div>
  );
}

/**
 * Word for word and nobody's: its computer reports the words, never who sent them, and words can claim any sender (a note of
 * Fleet's too). A long one is two lines, and a tap opens it: the owner reads the answer, seldom what they asked.
 */
function LastPrompt({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const words = <>Last prompt: {text}</>;
  // Shorter than this it is no more than two lines on the narrowest phone.
  if (text.length <= 60 && !text.includes('\n')) return <div className="muted small last-prompt" data-testid="session-last-prompt">{words}</div>;
  return (
    <button type="button" className="muted small last-prompt" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="session-last-prompt">
      <span className={open ? '' : 'two-lines'}>{words}</span>
    </button>
  );
}
