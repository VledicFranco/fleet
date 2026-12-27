// This week's numbers beside last week's, in one line (H-12, AC-3): read as the owner opens the canvas or comes back to it,
// every minute it stays open, and as a card or a question comes or is answered. What stands in <i> a phone leaves out, and so
// does a canvas too narrow for it beside the conversation with Lysica. From a hub that does not say, nothing: no zero that nobody counted.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Measured } from '@fleet/protocol';
import { measureApi } from '../data/index.ts';
import { useFleet } from '../kit/index.ts';
import { figures } from './words.ts';

const EVERY_MS = 60_000;

/**
 * A canvas that shares the window with the conversation, or letters wider than most (a computer's own font, larger text),
 * make the line longer than its place. Its numbers are never cut: first the words a phone leaves out go, then «last» (one
 * bracket reads like the others), then every letter is a little smaller, until it fits.
 */
function fit(line: HTMLElement | null) {
  if (!line) return;
  const over = () => line.scrollWidth > line.clientWidth;
  line.removeAttribute('data-brief');
  line.removeAttribute('data-tight');
  line.style.setProperty('--fit', '1');
  if (over()) line.setAttribute('data-brief', '');
  if (over()) line.setAttribute('data-tight', '');
  for (let size = 98; over() && size >= 60; size -= 2) line.style.setProperty('--fit', String(size / 100));
}

/** `beside`: how much of the window's width the conversation with Lysica takes: the line fits itself anew as that changes. */
export function Week({ beside = 0 }: { beside?: number }) {
  const [m, setM] = useState<Measured | null>(null);
  const { cards, sessions } = useFleet();
  /** The decision cards and Claude Code's questions that are open, whether to trust a folder among them, as the page hears of them. */
  const waits = [...cards.filter((c) => c.state === 'open').map((c) => c.id), ...sessions.flatMap((s) => (s.pendingPermission ? [`${s.id} ${s.pendingPermission.at}`] : s.gate === 'trust' ? [`${s.id} trust`] : []))].join();
  useEffect(() => {
    let gone = false;
    const read = () => {
      if (!document.hidden) measureApi.read().then((now) => { if (!gone) setM(now); }, () => { /* away: what was read stays */ });
    };
    read();
    const timer = setInterval(read, EVERY_MS);
    document.addEventListener('visibilitychange', read);
    return () => { gone = true; clearInterval(timer); document.removeEventListener('visibilitychange', read); };
  }, [waits]);
  const line = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => fit(line.current), [m, beside]);
  useEffect(() => {
    const again = () => fit(line.current);
    addEventListener('resize', again);
    return () => removeEventListener('resize', again);
  }, []);
  if (!m?.week) return null;
  const all = figures(m);
  return (
    <p ref={line} className="week" data-testid="week" title={`This week, and last week in brackets: ${all.map((f) => `${f.now} (${f.before}) ${f.what}`).join(', ')}`}>
      <i>This week</i>
      {all.map((f, i) => (
        <span key={f.is} data-testid={`week-${f.is}`}><b>{f.now}</b> ({i === 0 && <em>last </em>}{f.before}){f.wide && <i> {f.wide}</i>}{f.word && ` ${f.word}`}</span>
      ))}
    </p>
  );
}
