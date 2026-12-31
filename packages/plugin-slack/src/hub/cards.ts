// The card of one workspace: the one every chat plugin draws, with what the last round read and what it could not.
import type { Connection } from '@fleet/plugin-kit';
import { chatCard, waitingIn } from '@fleet/plugin-kit/chat';
import type { CardDraft } from '@fleet/protocol';
import { manifest } from '../index.ts';
import type { Data } from './model.ts';

const many = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`;

function readOf({ read, of }: Data['round']): string {
  if (!of) return 'Slack shows no conversation to read';
  if (read < of) return `Read ${read} of ${of} conversations in this round`;
  return of === 1 ? 'Read the one conversation' : `Read all ${of} conversations`;
}

const coverageOf = (r: Data['round']): string => [
  readOf(r),
  ...(r.late ? [`${r.late} still to read`] : []),
  ...(r.part ? [`${r.part} read only in part`] : []),
  ...(r.threads ? [`${many(r.threads, 'thread')} still to read`] : []),
  ...(r.refused ? [`${r.refused} could not be read`] : []),
  ...(r.apps ? [`${many(r.apps, 'chat')} with apps left out`] : []),
].join('. ');

/** Whether all there is to read was: while it is not, «nobody» is only true of the rest. */
const isWhole = (r: Data['round']): boolean => r.of > 0 && r.late + r.part + r.threads + r.refused === 0;

/** The same for Lysica. */
export const factsOf = ({ round: r }: Data) => ({
  whole: isWhole(r), conversations: r.of, toRead: r.late, readInPart: r.part, threadsToRead: r.threads, refused: r.refused, chatsWithApps: r.apps,
});

export function cardOf(c: Connection<object, Data>): CardDraft {
  const round = c.data?.round;
  const card = chatCard(c, { icon: manifest.icon, ...(round ? { coverage: coverageOf(round) } : {}) });
  // Never while people wait: their card is quiet too (H-22), and its headline names them.
  const nobody = c.data !== null && !waitingIn(c.data).length;
  return nobody && !(round && isWhole(round)) ? { ...card, headline: 'Nobody waits in what was read' } : card;
}
