// This week's numbers beside last week's, in one line (H-12, AC-3): read as the owner opens the canvas or comes back to it,
// every minute it stays open, and as a card or a question comes or is answered. What stands in <i> a phone leaves out. From a
// hub that does not say, nothing: no zero that nobody counted.
import { useEffect, useState } from 'react';
import type { Measured } from '@fleet/protocol';
import { measureApi } from '../data/index.ts';
import { useFleet } from '../kit/index.ts';
import { figures } from './words.ts';

const EVERY_MS = 60_000;

export function Week() {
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
  if (!m?.week) return null;
  const all = figures(m);
  return (
    <p className="week" data-testid="week" title={`This week, and last week in brackets: ${all.map((f) => `${f.now} (${f.before}) ${f.what}`).join(', ')}`}>
      <i>This week</i>
      {all.map((f, i) => (
        <span key={f.is} data-testid={`week-${f.is}`}><b>{f.now}</b> ({i === 0 && 'last '}{f.before}){f.wide && <i> {f.wide}</i>}{f.word && ` ${f.word}`}</span>
      ))}
    </p>
  );
}
