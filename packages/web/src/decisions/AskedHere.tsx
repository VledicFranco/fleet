// The decision cards a session asked, in its own panel, a worker's or Lysica's page: the panel covers the tray, and who opened a
// session that «asks you» came for the question. They are the tray's cards and follow its rules, but for the arrow that opens the
// session: it is open. The rule that an answer given here offers (H-10) stands where its card stood, in the tray's words, until the
// panel is closed; from then on it is in the tray alone: it waits for nothing, and here it would take the conversation's room for a day.
import { useMemo, useRef } from 'react';
import { useCommander } from '../data/index.ts';
import { useFleet, useLost, useSteady } from '../kit/index.ts';
import { decisions, holdsUp } from './decide.ts';
import { DecisionCard, type PluginActs } from './Decisions.tsx';

/** A decision card has no button of a plugin's. */
const NONE: PluginActs = { press: async () => undefined, mend: async () => undefined, openLink: () => undefined };

export function AskedHere({ session }: { session: string }) {
  const { cards, sessions, offers } = useFleet();
  const lost = useLost() !== null;
  // Who asks is said by the name she goes by, when it is her.
  const her = useCommander().name;
  /** The cards that were asked here since the panel was opened: a rule has its card's id. */
  const stood = useRef(new Set<string>());
  const items = useMemo(() => {
    const mine = cards.filter((c) => c.asker.kind === 'session' && c.asker.sessionId === session);
    for (const c of mine) if (c.state === 'open') stood.current.add(c.id);
    return decisions({ online: new Set(), sessions: [], everyone: sessions, suggestions: new Map(), tasks: [], cards: mine, offers: offers.filter((o) => stood.current.has(o.id)) })
      .map((d) => ({ ...d, options: d.options.filter((o) => o.answer !== 'go') }));
  }, [cards, sessions, offers, session, her]);
  // A question that comes meanwhile goes before the rule.
  const rows = useSteady(items, (d) => d.key, Infinity, holdsUp);
  if (!rows.length) return null;
  return <div className="asked-here" data-testid="asked-here">{rows.map((r) => <DecisionCard key={r.key} d={r.item} gone={r.gone} lost={lost} plugins={NONE} />)}</div>;
}
