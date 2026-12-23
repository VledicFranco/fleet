// The page a login asks to open, as buttons over its terminal: an address in a terminal cannot be pressed on a phone, nor
// copied whole where it is broken over many rows.
import { useEffect, useRef, useState } from 'react';
import { ui } from '../data/index.ts';
import { AnswerButton, Host, Icon } from '../kit/index.ts';

export function LoginLink({ href }: { href: string }) {
  const words = useRef<HTMLElement>(null);
  /** How often it could not be copied: from then on it is shown, and each time selected. */
  const [byHand, setByHand] = useState(0);
  useEffect(() => { if (byHand && words.current) window.getSelection()?.selectAllChildren(words.current); }, [byHand]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(href);
      ui.toast('ok', 'Link copied');
    } catch {
      // No clipboard on a plain-http page: the address is shown, for the owner to copy.
      setByHand((n) => n + 1);
      ui.toast('info', 'Selected: copy it from there');
    }
  };
  return (
    <>
      <div className="row gap wrap">
        <AnswerButton answers={href} className="btn btn-primary" onClick={() => { window.open(href, '_blank', 'noopener,noreferrer'); }} data-testid="login-open">Open the login page <Host href={href} /></AnswerButton>
        <AnswerButton answers={href} className="btn" onClick={() => void copy()} data-testid="login-copy"><Icon name="copy" /> Copy the link</AnswerButton>
      </div>
      {byHand > 0 && <span className="copy-command"><code ref={words} data-testid="login-address">{href}</code></span>}
    </>
  );
}
