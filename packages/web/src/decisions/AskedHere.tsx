// The decision cards a session asked, in its own panel, a worker's or Lysica's page: the panel covers the tray, and who opened a
// session that «asks you» came for the question. They are the tray's cards and follow its rules, but for the arrow that opens the
// session: it is open. The rule that an answer given here offers (H-10) stands where its card stood, in the tray's words, until the
// panel is closed; from then on it is in the tray alone: it waits for nothing, and here it would take the conversation's room for a day.
// On Lysica's page one question stands at a time, the nearest end first, and what is there keeps its place; so of the rules behind it (H-21).
import { useLayoutEffect, useMemo, useRef } from 'react';
import { useCommander } from '../data/index.ts';
import { useFleet, useLost, useSteady } from '../kit/index.ts';
import { decisions, holdsUp, isHers } from './decide.ts';
import { DecisionCard, type OnAnswer, type PluginActs } from './Decisions.tsx';

/** A decision card has no button of a plugin's. */
const NONE: PluginActs = { press: async () => undefined, mend: async () => undefined, openLink: () => undefined };

/** What stands there now, for the page around it: the keys of all of it in its order, one on a line, and the first one's question while it can be answered. */
export interface Stands { keys: string; asks: string | null }

/** `session`: whose panel it is. Null: Lysica's page while no session of hers runs, and then what any of hers asked. `one`: a question at a time. `onAnswer`: as DecisionCard's. */
export function AskedHere({ session, one = false, onStands, onAnswer }: { session: string | null; one?: boolean; onStands?: (now: Stands) => void; onAnswer?: OnAnswer }) {
  const { cards, sessions, offers } = useFleet();
  const lost = useLost() !== null;
  // Who asks is said by the name she goes by, when it is her.
  const her = useCommander().name;
  /** The cards that were asked here since the panel was opened: a rule has its card's id. */
  const stood = useRef(new Set<string>());
  const items = useMemo(() => {
    const mine = cards.filter((c) => (session === null ? isHers(c, sessions) : c.asker.kind === 'session' && c.asker.sessionId === session));
    for (const c of mine) if (c.state === 'open') stood.current.add(c.id);
    return decisions({ online: new Set(), sessions: [], everyone: sessions, suggestions: new Map(), tasks: [], cards: mine, offers: offers.filter((o) => stood.current.has(o.id)) })
      .map((d) => ({ ...d, options: d.options.filter((o) => o.answer !== 'go') }));
  }, [cards, sessions, offers, session, her]);
  // A question that comes meanwhile goes before the rule.
  const keep = one ? 1 : Infinity, asked = useSteady(items.filter(holdsUp), (d) => d.key, keep), offered = useSteady(items.filter((d) => !holdsUp(d)), (d) => d.key, keep);
  const rows = [...asked.slice(0, keep), ...offered.slice(0, keep)];
  const keys = rows.map((r) => r.key).join('\n'), asks = rows[0]?.item.kind === 'card' && !rows[0].gone ? rows[0].item.what : null;
  useLayoutEffect(() => onStands?.({ keys, asks }), [keys, asks]);
  if (!rows.length) return null;
  return <div className="asked-here" data-testid="asked-here">{rows.map((r) => <DecisionCard key={r.key} d={r.item} gone={r.gone} lost={lost} plugins={NONE} onAnswer={onAnswer} />)}</div>;
}
