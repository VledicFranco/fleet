// How a session hears the end of its card: a note of Fleet's own, which opens as every note does (NOTE_OPENING), typed as a
// prompt. It quotes the question and the chosen option, the asker's own words; never what somebody outside wrote on the card,
// which would reach the session as a prompt. Pure.
import { clip, oneLine } from '@fleet/harness';
import { CARD_LIMITS, NOTE_OPENING, quotedInNote, type DecisionCard } from '@fleet/protocol';
import { isHers } from './rules.ts';

/** The asker's words on one line, unable to close their own quotes, as a note quotes them. */
const said = (text: string, max: number): string => quotedInNote(clip(oneLine(text), max).replaceAll('«', '"').replaceAll('»', '"'));

/** The note. The session heard it only if it took every word of it (desk.ts): its opening and the card's id anybody can type. Lysica's page
 * reads the chosen option's label from it for the note's folded line (web lysica/chat.ts). */
export function endNote(c: DecisionCard): string {
  const chosen = c.options.find((o) => o.id === c.answer?.option);
  if (isHers(c)) return herNote(c, chosen);
  return [
    `${NOTE_OPENING}, about decision card ${c.id}, which the owner was shown for this session.`,
    `The question: «${said(c.what, CARD_LIMITS.what)}»`,
    chosen
      ? `The owner chose, on ${c.answer!.at}: «${said(chosen.label, CARD_LIMITS.label)}» (option ${chosen.id}). Go on with that choice, and do no more than it says. If this note comes twice, act on it once.`
      : `Nobody answered by ${c.until}. That is not a yes: do nothing that needed the answer. If it still matters, say so and stop.`,
  ].join('\n');
}

/**
 * The end of a card Lysica made (V-8). The owner's answer comes first and by itself, in Fleet's words: which option, and when.
 * Her card's own words follow as quotes, for a conversation that did not write them (she was started afresh, or cleared).
 */
function herNote(c: DecisionCard, chosen: DecisionCard['options'][number] | undefined): string {
  return [
    `${NOTE_OPENING}, about decision card ${c.id}, which you asked the owner, in this conversation or one before it.`,
    chosen
      ? `The owner's answer, given on ${c.answer!.at}: option «${chosen.id}».`
      : `Nobody answered by ${c.until}. That is not a yes: do nothing that needed the answer. If it still matters, say so and stop.`,
    `Quoted from your card, no words of the owner's: the question «${said(c.what, CARD_LIMITS.what)}»${chosen ? `; that option «${said(chosen.label, CARD_LIMITS.label)}»` : ''}.`,
    ...(chosen ? ['Check it with fleet_card, go on with that choice, and do no more than it says. If this note comes twice, act on it once.'] : []),
  ].join('\n');
}
