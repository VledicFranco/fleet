// What the owner's tray shows of the plugins and the decision cards (web decisions/decide.ts), as the digest says it, pure
// (A-17): by the rules the page draws it with (web kit/plugins.ts `waits` and `troubleOf`), the cards whose lines wait for
// the owner and the connections they have to log in again or finish setting up. Never a word of a card: other people wrote
// them, or Lysica with nothing kept of what she had read before (the board's). Ids and counts only, which no one writes.
import type { CardItem, DecisionCard, PluginCard, PluginState } from '@fleet/protocol';
import type { TroubledConnection, WaitingCard } from './records.ts';

/**
 * Lysica's own board. Until she may ask by a decision card (V-8), a line of hers there that needs the owner is how she asks
 * them, and an event she sends them is `carded` as `board:<its card>` (@fleet/protocol CARDED_WHERE): her questions, listed first.
 */
export const BOARD = 'board';

export interface Tray {
  /** On the board: what she asked the owner. */
  asked: WaitingCard[];
  /** On the other plugins' cards: what they found in the owner's calendars and chats. */
  found: WaitingCard[];
  connections: TroubledConnection[];
}

const listed = (c: PluginCard): CardItem[] => c.blocks.flatMap((b) => (b.type === 'list' ? b.items : []));

export function trayOf(plugins: readonly PluginState[]): Tray {
  const asked = new Map<string, WaitingCard>(), found = new Map<string, WaitingCard>();
  /** Connections a card waits for as a whole: it says itself what is wrong with them. */
  const said = new Set<string>();
  for (const p of plugins) {
    for (const c of p.cards) {
      const lines = listed(c).filter((i) => i.tone === 'needs-you');
      // A card that waits as a whole, without a line that says why, says it in its headline.
      if (!lines.length && c.tone !== 'needs-you') continue;
      if (!lines.length && c.instance) said.add(c.instance);
      const id = `${p.id}:${c.id}`, into = p.id === BOARD ? asked : found;
      const was = into.get(id); // the same card of another connection of the plugin
      const question = [was?.question, ...(lines.length ? lines.map((i) => i.title) : [c.headline ?? c.title])].filter(Boolean).join('; ');
      // When the board's was written, which is when she asked. Another plugin's card is read again all the time: it says when it was read, which is no news.
      const at = p.id === BOARD && c.at ? latest(was?.at, new Date(c.at).toISOString()) : undefined;
      into.set(id, { id, question, ...(at ? { at } : {}), lines: (was?.lines ?? 0) + Math.max(lines.length, 1), integrity: 'untrusted' });
    }
  }
  const connections = plugins.flatMap((p) => p.instances.flatMap((i): TroubledConnection[] => ((i.health === 'auth' || i.health === 'setup') && !said.has(i.id) ? [{ plugin: p.id, id: i.id, health: i.health }] : [])));
  return { asked: [...asked.values()], found: [...found.values()], connections };
}

const latest = (a: string | undefined, b: string): string => (a && a > b ? a : b);

/**
 * The decision cards that wait for the owner (H-9), as the digest lists them (`CardSource`): by `card:<id>`, as an event `carded`
 * there names one, and when it was asked. Never a word of one, by the same rule as the board's: whoever asked may have been
 * steered by what they read, and somebody outside wrote its `outside`.
 */
export const waitingCards = (cards: readonly DecisionCard[]): WaitingCard[] =>
  cards.filter((c) => c.state === 'open').map((c) => ({ id: `card:${c.id}`, question: c.what, at: c.createdAt, integrity: 'untrusted' }));
