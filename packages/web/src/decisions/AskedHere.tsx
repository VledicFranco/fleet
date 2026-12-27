// The decision cards a session asked, in its own panel, a worker's or Lysica's page: the panel covers the tray, and who opened a
// session that «asks you» came for the question. They are the tray's cards and follow its rules, but for the arrow that opens the
// session: it is open. The rule that an answer given here offers (H-10) stands where its card stood, in the tray's words, until the
// panel is closed; from then on it is in the tray alone: it waits for nothing, and here it would take the conversation's room for a day.
// In Lysica's conversation one question stands at a time, the nearest end first, and what is there keeps its place; so of the rules behind it (H-21).
// Where the tray stands beside it (her conversation beside the canvas) the rule is in the tray from the start: nothing is asked twice.
// Which of her questions stands in her conversation is decided once for the page (`useAsked`, called by app/App.tsx through lysica's `useHerAsked`) and given to her
// conversation and to the canvas in the same drawing (`HerAsked`): the tray leaves that one out and has what waits behind it, so none is in both, none in neither, and
// the canvas is never laid out for a tray that goes again at once.
import { createContext, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { useCommander } from '../data/index.ts';
import { useFleet, useLost, useSteady } from '../kit/index.ts';
import { decisions, holdsUp, isHers } from './decide.ts';
import { DecisionCard, type OnAnswer, type PluginActs } from './Decisions.tsx';

/** A decision card has no button of a plugin's. */
const NONE: PluginActs = { press: async () => undefined, mend: async () => undefined, openLink: () => undefined };

/** What stands there now, for the page around it: the keys of all of it in its order, one on a line, and the first one's question while it can be answered. */
export interface Stands { keys: string; asks: string | null }
/** That, with what is drawn of it. */
export interface Asked extends Stands { rows: ReturnType<typeof useSteady<ReturnType<typeof decisions>[number]>> }
const NOTHING: Asked = { rows: [], keys: '', asks: null };

/**
 * What a panel shows of what was asked there. `session`: whose panel it is. Null: Lysica's conversation while no session of hers runs, and then what any of hers asked.
 * `one`: a question at a time. `beside`: the tray is in sight beside this, and has the rule an answer offers. `off`: nothing is asked there now, as in a panel that is closed.
 */
export function useAsked(session: string | null, { one = false, beside = false, off = false }: { one?: boolean; beside?: boolean; off?: boolean } = {}): Asked {
  const { cards, sessions, offers } = useFleet();
  // Who asks is said by the name she goes by, when it is her.
  const her = useCommander().name;
  /** The cards that were asked here since the panel was opened: a rule has its card's id. */
  const stood = useRef(new Set<string>());
  const items = useMemo(() => {
    const mine = off ? [] : cards.filter((c) => (session === null ? isHers(c, sessions) : c.asker.kind === 'session' && c.asker.sessionId === session));
    // Beside the tray none is kept: the rule is the tray's there, and stays its once this is the page again (as after a panel was closed).
    if (beside || off) stood.current.clear(); else for (const c of mine) if (c.state === 'open') stood.current.add(c.id);
    return decisions({ online: new Set(), sessions: [], everyone: sessions, suggestions: new Map(), tasks: [], cards: mine, offers: beside || off ? [] : offers.filter((o) => stood.current.has(o.id)) })
      .map((d) => ({ ...d, options: d.options.filter((o) => o.answer !== 'go') }));
  }, [cards, sessions, offers, session, her, beside, off]);
  // A question that comes meanwhile goes before the rule.
  const keep = one ? 1 : Infinity, asked = useSteady(items.filter(holdsUp), (d) => d.key, keep), offered = useSteady(items.filter((d) => !holdsUp(d)), (d) => d.key, keep);
  const rows = [...asked.slice(0, keep), ...offered.slice(0, keep)];
  // Closed, it shows nothing, also of what was just answered there: that keeps its place for a moment only where it is drawn.
  return off ? NOTHING : { rows, keys: rows.map((r) => r.key).join('\n'), asks: rows[0]?.item.kind === 'card' && !rows[0].gone ? rows[0].item.what : null };
}

/** What stands in Lysica's conversation of what she asks, where the page decided it for her conversation and the canvas at once (app/App.tsx); null: her conversation decides it. */
export const HerAsked = createContext<Asked | null>(null);

interface Props { session: string | null; one?: boolean; beside?: boolean; onStands?: (now: Stands) => void; onAnswer?: OnAnswer }

/** `session`, `one`, `beside`: as `useAsked`'s; with `one` it is her conversation, which draws what the page decided where it did (`HerAsked`). `onAnswer`: as DecisionCard's. */
export function AskedHere(props: Props) {
  const given = useContext(HerAsked);
  return props.one && given ? <Rows asked={given} onStands={props.onStands} onAnswer={props.onAnswer} /> : <Own {...props} />;
}

function Own({ session, one, beside, onStands, onAnswer }: Props) {
  return <Rows asked={useAsked(session, { one, beside })} onStands={onStands} onAnswer={onAnswer} />;
}

function Rows({ asked: { rows, keys, asks }, onStands, onAnswer }: { asked: Asked } & Pick<Props, 'onStands' | 'onAnswer'>) {
  const lost = useLost() !== null;
  useLayoutEffect(() => onStands?.({ keys, asks }), [keys, asks]);
  if (!rows.length) return null;
  return <div className="asked-here" data-testid="asked-here">{rows.map((r) => <DecisionCard key={r.key} d={r.item} gone={r.gone} lost={lost} plugins={NONE} onAnswer={onAnswer} />)}</div>;
}
