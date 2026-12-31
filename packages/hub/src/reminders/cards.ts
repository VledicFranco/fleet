// The card on which Lysica says the day of a to-do ends with that to-do (A-13): told by voice that it is done she closes it, and the card would stand for weeks, one of the
// five of hers that may wait. She settles the day's event to the card (`carded`, ADR-020), so the hub knows which card says which day. It is looked up each time in what the
// hub keeps and never remembered: a card left standing by a hub before this one, or while none ran, is found by the next look.
import type { DecisionCard } from '@fleet/protocol';
import type { Db } from '../store/index.ts';
import type { Workstreams } from '../workstreams/index.ts';
import { endsCard, saysDay } from './rules.ts';

/** The decision cards as this needs them: those that wait for the owner, and taking one back (cards/, wired in parts.ts). */
export interface AskedCards { open(): DecisionCard[]; takeBack(id: string, why: string): void }

/** What the owner reads who tapped it in that very moment. */
const WHY = 'each to-do it was for is closed or has another day';
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Takes back each card of hers that was asked for the days of to-dos alone, once every one of them is over. Never throws. */
export function endDayCards(db: Pick<Db, 'outside'>, workstreams: Pick<Workstreams, 'get'>, cards: AskedCards): void {
  try {
    for (const card of cards.open()) {
      if (card.by !== 'supervisor') continue;
      try {
        const days = db.outside.cardedTo(card.id).map(saysDay);
        if (days.length && days.every((d) => d && endsCard(workstreams.get(d.workstream), d.day, card.createdAt))) cards.takeBack(card.id, WHY);
      } catch (e) { console.error(`[fleet-hub] card ${card.id} could not end with its to-do: ${said(e)}`); }
    }
  } catch (e) { console.error(`[fleet-hub] no card can end with its to-do: ${said(e)}`); }
}
