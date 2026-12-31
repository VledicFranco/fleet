// The one vocabulary of states on the page (ADR-017, UX.md rule 15): six, each its own shape and its own colour, so it
// reads in greyscale and at a glance. Filled means «act»; outlined means «leave it». Everything the canvas draws, a
// session, an account, a computer, a plugin's card, is in one of them. The rules are pure; `ToneIcon` draws them.
import type { AccountInfo, SessionInfo, TaskInfo, Tone } from '@fleet/protocol';
import type { ReactNode } from 'react';
import { attention, stateWords } from './attention.ts';
import { accountRefused } from './plan.ts';

export type { Tone };

export const TONE_WORDS: Record<Tone, string> = {
  'needs-you': 'needs you', broken: 'broken', working: 'working', done: 'done', quiet: 'quiet', unknown: 'not known',
};
/** Most urgent first: a group shows its most urgent member's. */
const URGENCY: readonly Tone[] = ['needs-you', 'broken', 'working', 'done', 'unknown', 'quiet'];

/** A tone from a newer hub that this page does not know is drawn as not known. */
export const asTone = (t: string | undefined): Tone => (t !== undefined && (URGENCY as readonly string[]).includes(t) ? t as Tone : 'unknown');
/** Its place in a list that has the most urgent first: 0 is what needs the owner. */
export const urgencyOf = (t: Tone): number => URGENCY.indexOf(asTone(t));
export const worstTone = (tones: Iterable<Tone>): Tone => { const all = new Set(tones); return URGENCY.find((t) => all.has(t)) ?? 'quiet'; };

/** `online`: its computer answers. One that does not says nothing true about its sessions. `asks`: as `attention`'s. */
export function sessionTone(s: SessionInfo, suggestions: number, online: boolean, asks: string | null = null): Tone {
  if (s.state === 'exited') return 'done';
  if (!online) return 'unknown';
  if (attention(s, suggestions, online, asks)) return 'needs-you';
  return s.state === 'busy' || s.state === 'spawning' ? 'working' : 'quiet';
}

/**
 * What a session is doing, as far as it is known. `why`: why it needs the owner (`attention`). One that waits on a decision
 * card or has a suggestion is idle, or at work, besides: that word beside the sign of «needs you» would say it is not needed.
 */
export const sessionWords = (s: SessionInfo, tone: Tone, why: ReturnType<typeof attention> = null): string =>
  (tone === 'unknown' ? TONE_WORDS.unknown : why?.kind === 'card' ? 'asks you' : why?.kind === 'suggestion' ? 'has a suggestion' : stateWords(s));

/** An account out of usage comes back on its own: only a login is the owner's, and a plan that ended or is unpaid, on a computer that is there for it. */
export const accountTone = (a: AccountInfo, online: boolean): Tone => (!online || a.status === 'unknown' ? 'unknown' : a.status === 'needs-login' || accountRefused(a) ? 'needs-you' : 'quiet');

/** A task that waits for the owner's word is answered on the hub: its computer need not be there. */
export function taskTone(t: TaskInfo, online: boolean): Tone {
  if (t.status === 'suspended') return 'needs-you';
  if (taskEnded(t)) return 'done';
  return !online ? 'unknown' : t.status === 'queued' ? 'quiet' : 'working';
}
/** It goes on no more, whatever came of it. */
export const taskEnded = (t: TaskInfo): boolean => t.status === 'solved' || t.status === 'residual' || t.status === 'canceled';
/** It ended without what it was for (A-25): Lysica's to act on first, so it is `done` as one that was solved is, in another shape (`ToneIcon`, `unsolved`). */
export const taskUnsolved = (t: TaskInfo): boolean => t.status === 'residual';

/** A computer that answers is as it should be, unless it starts no new worker until the owner acts (`full`: takes.tsx `useFull`); one that does not says nothing. */
export const nodeTone = (online: boolean, full: boolean): Tone => (!online ? 'unknown' : full ? 'needs-you' : 'quiet');

const DECISION = 'M12 1.8 22.2 12 12 22.2 1.8 12z';
const SHAPE: Record<Tone, JSX.Element> = {
  'needs-you': <><path className="tone-fill" d={DECISION} /><path className="tone-mark" d="M12 7v6M12 16.6v.1" /></>,
  broken: <><path className="tone-fill" d="M8 2h8l6 6v8l-6 6H8l-6-6V8z" /><path className="tone-mark" d="m8.8 8.8 6.4 6.4M15.2 8.8l-6.4 6.4" /></>,
  working: <><circle cx="12" cy="12" r="8.4" opacity=".28" /><path className="tone-turn" d="M12 3.6a8.4 8.4 0 0 1 8.4 8.4" /></>,
  done: <><circle cx="12" cy="12" r="9" /><path d="m7.8 12.4 2.9 2.9 5.6-6" /></>,
  quiet: <circle cx="12" cy="12" r="4.2" />,
  unknown: <><circle cx="12" cy="12" r="8.6" strokeDasharray="3.2 3.6" /><path d="M9 15l6-6" opacity=".7" /></>,
};
/** Done, and not solved: the ring of `done` with a cross where that has its check. Not filled, for it asks nothing of the owner. */
const UNSOLVED = <><circle cx="12" cy="12" r="9" /><path d="m8.7 8.7 6.6 6.6M15.3 8.7l-6.6 6.6" /></>;

/** The shape of what needs the owner, as an outline: none does (the status line's 0 where a phone has no room for the words, H-22). It is no state, and marks nothing as one. */
export function NoDecisionIcon({ size = 18 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinejoin="round" aria-hidden="true"><path d={DECISION} /></svg>;
}

/** The state's shape, with its words for whoever does not see it. `label` empty: the words stand beside it already. `unsolved`: what is done here is not solved. */
export function ToneIcon({ tone, unsolved = false, size = 18, label }: { tone: Tone; unsolved?: boolean; size?: number; label?: string }) {
  const not = unsolved && tone === 'done', words = label ?? (not ? 'not solved' : TONE_WORDS[tone]);
  return (
    <span className={`tone tone-${tone}${not ? ' tone-unsolved' : ''}`} data-tone={tone} data-unsolved={not || undefined}>
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{not ? UNSOLVED : SHAPE[tone]}</svg>
      {words && <span className="sr">{words}</span>}
    </span>
  );
}

/** A state beside a name: its shape and its words. */
export function ToneBadge({ tone, unsolved, children, ...more }: { tone: Tone; unsolved?: boolean; children: ReactNode } & JSX.IntrinsicElements['span']) {
  return <span className="badge" data-tone={tone} {...more}><ToneIcon tone={tone} unsolved={unsolved} size={13} label="" />{children}</span>;
}
