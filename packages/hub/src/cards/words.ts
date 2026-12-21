// How a session hears the end of its card: a note of Fleet's own, which opens as every note does (NOTE_OPENING), typed as a
// prompt. It quotes the question and the chosen option, the asker's own words; never what somebody outside wrote on the card,
// which would reach the session as a prompt. Pure.
import { clip, oneLine } from '@fleet/harness';
import { CARD_LIMITS, NOTE_OPENING, type DecisionCard } from '@fleet/protocol';

/** In the note's first line, so it is found in what the session says it took, however much was typed in front of it. */
export const cardMark = (id: string): string => `${NOTE_OPENING}, about decision card ${id}`;

/** The asker's words on one line, unable to close their own quotes; an `@` at the start of a word would make Claude Code attach that file. */
const said = (text: string, max: number): string =>
  clip(oneLine(text), max).replaceAll('«', '"').replaceAll('»', '"').replace(/(^|\s)@(?=\S)/g, '$1\\@');

export function endNote(c: DecisionCard): string {
  const chosen = c.options.find((o) => o.id === c.answer?.option);
  return [
    `${cardMark(c.id)}, which the owner was shown for this session.`,
    `The question: «${said(c.what, CARD_LIMITS.what)}»`,
    chosen
      ? `The owner chose, on ${c.answer!.at}: «${said(chosen.label, CARD_LIMITS.label)}» (option ${chosen.id}). Go on with that choice, and do no more than it says. If this note comes twice, act on it once.`
      : `Nobody answered by ${c.until}. That is not a yes: do nothing that needed the answer. If it still matters, say so and stop.`,
  ].join('\n');
}
