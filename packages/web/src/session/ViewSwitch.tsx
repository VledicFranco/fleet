// Which view a session's page shows: its chat or its terminal, and the one switch for those and its browser, which it names only where the page has room for one of them.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { useLocal } from '../data/index.ts';
import type { Pane } from '../browser/index.ts';
import { asksInTerminal } from './Chat.tsx';

export type View = 'chat' | 'terminal';

/**
 * Which of the two a session's page shows, decided once as it opens and from then on by the owner alone, so that nothing changes under their finger. The terminal: of a login and of
 * Lysica, whose conversation has a page of its own, always; of a worker, where only that can answer what it asks. Otherwise what the owner chose last, at first the chat.
 * The browser is none of them: it stands over the one chosen here (browser/Pane.tsx), which is there again once it goes.
 */
export function useView(s: SessionInfo): { view: View; /** The owner's choice, for the pages they open next too. */ choose: (v: View) => void; /** For this page alone. */ show: (v: View) => void } {
  const [last, setLast] = useLocal<View>('session.view', 'chat');
  const [view, show] = useState<View>(s.role !== 'worker' || asksInTerminal(s) || last === 'terminal' ? 'terminal' : 'chat');
  return { view, choose: (v) => { setLast(v); show(v); }, show };
}

const NAMES = { chat: 'Chat', terminal: 'Terminal', browser: 'Browser' } as const;

/**
 * `chat`: whether this session's page has one. `browses`: it has a browser, open or not: its button comes and goes in a room that is always kept, so that a tap meant for
 * «Terminal» finds it where it was. `under`: the button of the view under the browser, for whoever works by keyboard; `goOn` leads there. Null where there is one view alone.
 */
export function ViewSwitch({ view, choose, chat, browses, pane, under, goOn }: { view: View; choose: (v: View) => void; chat: boolean; browses: boolean; pane: Pane; under: RefObject<HTMLButtonElement>; goOn: () => void }) {
  const browser = useRef<HTMLButtonElement>(null), { offered, setOne } = pane;
  // The stylesheet knows whether the page has room for the browser beside the rest, and takes its button away there (browser/browser.css).
  useLayoutEffect(() => {
    const e = browser.current;
    if (!e) return;
    // It may have lost the keys already as it is looked at (`onBlur` below), or have them still.
    const look = () => { const one = e.clientHeight > 0; if (!one && document.activeElement === e) goOn(); setOne(one); }, watch = new ResizeObserver(look);
    look();
    watch.observe(e);
    return () => watch.disconnect();
  }, [offered]);
  if (!chat && !offered) return null;
  const now = pane.over ? 'browser' : view;
  const button = (v: keyof typeof NAMES, press: () => void) => (
    <button key={v} ref={v === 'browser' ? browser : v === view ? under : undefined} type="button" className={`pill${now === v ? ' on' : ''}${v === 'browser' ? ' view-browser' : ''}`} aria-pressed={now === v} onClick={press} onBlur={v === 'browser' ? (e) => { if (!e.currentTarget.clientHeight) goOn(); } : undefined} data-testid={`view-${v}`}>{NAMES[v]}</button>
  );
  return (
    <div className={`view-place${chat ? browses ? ' three' : '' : ' no-chat'}`}>
      <div className="view-switch" role="group" aria-label="Show this session as" data-testid="view-switch">
        {chat && button('chat', () => choose('chat'))}
        {button('terminal', () => choose('terminal'))}
        {offered && button('browser', () => pane.show(true))}
      </div>
      {browses && !offered && <span className="view-switch view-room" aria-hidden="true"><span className="pill">{NAMES.browser}</span></span>}
    </div>
  );
}
