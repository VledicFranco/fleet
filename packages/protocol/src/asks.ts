// What a session waits for, as everyone who sends it something must know it: the node before it types, the hub before it
// asks the node, the page before it offers a button. Zod-free: the browser bundle uses it.
import type { SessionInfo } from './model.ts';

/** A permission that is asked for. `at`, when it was asked, tells it from the same words asked again. */
export type Asked = NonNullable<SessionInfo['pendingPermission']>;

/** One question, not two with the same words. A node of an older release says no time: then the words decide. */
export const sameQuestion = (a: Asked | null | undefined, b: Asked | null | undefined): boolean =>
  !!a && !!b && a.tool === b.tool && a.summary === b.summary && (a.at === undefined || b.at === undefined || a.at === b.at);

/**
 * Why no prompt may be typed into it now, or null. While Claude Code asks something, what is typed is lost and the Enter after it
 * takes the marked answer: «no, do not» would approve. A login is open to it: that is where its code goes.
 */
export function promptRefusal(s: Pick<SessionInfo, 'state' | 'gate'>): string | null {
  if (s.state === 'awaiting-permission') return 'It asks for a permission: answer that first';
  if (s.state !== 'gate' || s.gate === 'login') return null;
  return s.gate === 'trust' ? 'It asks whether to trust its folder: answer that first' : 'It is at a setup screen: finish that in its terminal first';
}
