// The decision cards a session asked, in its own panel, a worker's or Lysica's page: the panel covers the tray, and who opened a
// session that «asks you» came for the question. They are the tray's cards and follow its rules, but for the arrow that opens the
// session: it is open.
import { useMemo } from 'react';
import { useCommander } from '../data/index.ts';
import { useFleet, useLost, useSteady } from '../kit/index.ts';
import { decisions } from './decide.ts';
import { DecisionCard, type PluginActs } from './Decisions.tsx';

/** A decision card has no button of a plugin's. */
const NONE: PluginActs = { press: async () => undefined, mend: async () => undefined, openLink: () => undefined };

export function AskedHere({ session }: { session: string }) {
  const { cards, sessions } = useFleet();
  const lost = useLost() !== null;
  // Who asks is said by the name she goes by, when it is her.
  const her = useCommander().name;
  const items = useMemo(() => decisions({
    online: new Set(), sessions: [], everyone: sessions, suggestions: new Map(), tasks: [], cards: cards.filter((c) => c.asker.kind === 'session' && c.asker.sessionId === session),
  }).map((d) => ({ ...d, options: d.options.filter((o) => o.answer !== 'go') })), [cards, sessions, session, her]);
  const rows = useSteady(items, (d) => d.key, Infinity);
  if (!rows.length) return null;
  return <div className="asked-here" data-testid="asked-here">{rows.map((r) => <DecisionCard key={r.key} d={r.item} gone={r.gone} lost={lost} plugins={NONE} />)}</div>;
}
