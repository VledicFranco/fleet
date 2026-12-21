// What the hub logs of a decision card (H-9, cards.ts): its audits, each the event `audit.<action>`, and the events that are none.
// The hub logs no other of a card (its desk's tests hold it to this list), and the page has plain words and a tone for each (web
// kit/events.ts). Imports nothing: the browser bundle takes it.

/** What the hub audits of a card, each logged as the event `audit.<action>`: asked, answered, withdrawn, its asker told, or never. */
export const CARD_AUDITS = ['card.create', 'card.answer', 'card.withdraw', 'card.told', 'card.lost'] as const;
/** What else it logs of one: it ended unanswered, and its asker could not be told yet (once for each reason). */
export const CARD_EVENTS = ['card.expired', 'card.untold'] as const;
/** Every kind of event the hub logs of a card, as its log has it. */
export const CARD_LOG: readonly string[] = [...CARD_AUDITS.map((a) => `audit.${a}`), ...CARD_EVENTS];
