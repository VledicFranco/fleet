// What is kept of a GitHub account, and the one rule that matters, pure: which pull requests wait for the owner, and why.
// Code decides it from the states GitHub computed; nothing anybody wrote in a title can change it.
import { z } from '@fleet/plugin-kit';

export const Thing = z.object({
  /** Made from GitHub's own id, so it stays when the title or the repository's name changes. */
  id: z.string(),
  /** Other people's words, already plain. `repo` is `owner/name`; `author` empty: the account is gone. */
  title: z.string(), repo: z.string(), author: z.string(),
  number: z.number(),
  /** Empty when it was not an address on GitHub. */
  url: z.string(),
  /** When it last changed. */
  at: z.iso.datetime({ offset: true }),
});
export type Thing = z.infer<typeof Thing>;

/** A pull request somebody wants reviewed: by the owner by name, or by a team they are in. */
export const Asked = Thing.extend({ direct: z.boolean() });
export type Asked = z.infer<typeof Asked>;

export const Mine = Thing.extend({
  draft: z.boolean(),
  merges: z.enum(['yes', 'conflicts', 'unknown']),
  /** `none`: somebody has to approve it, was asked to, or looked and did not. `unneeded`: no rule asks for that, and nobody was asked or looked. */
  review: z.enum(['approved', 'changes', 'none', 'unneeded']),
  /** False: in somebody else's project, where the owner has no right to merge. */
  mayMerge: z.boolean().optional(),
  /** `none`: it has no checks. `unread`: GitHub would not say. */
  checks: z.enum(['passed', 'failed', 'running', 'none', 'unread']),
});
export type Mine = z.infer<typeof Mine>;

/** `total`: how many GitHub counts, which can be more than were read. Null: it could not be read, which is not «none». */
const listOf = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), total: z.number() }).nullable();

export const Read = z.object({
  login: z.string(),
  asked: listOf(Asked), mine: listOf(Mine), issues: listOf(Thing),
  /** It said it left something else out. */
  partial: z.boolean(),
  /** An organization was left out, because it asks for single sign-on and this token has none there. */
  sso: z.boolean(),
});
export type Read = z.infer<typeof Read>;

export const Data = Read.extend({
  /** What the owner said «Not now» to: by its id, how it was then (`markOf`). */
  later: z.record(z.string(), z.string()),
});
export type Data = z.infer<typeof Data>;

export type Why =
  | 'review' | 'conflicts' | 'checks-failed' | 'changes-requested' | 'ready' | 'approved'
  | 'checks-running' | 'checking-merge' | 'checks-unread' | 'team-review' | 'in-review' | 'for-them' | 'draft' | 'other-card';
const WAITS: ReadonlySet<Why> = new Set(['review', 'conflicts', 'checks-failed', 'changes-requested', 'ready', 'approved']);
const STUCK: ReadonlySet<Why> = new Set(['conflicts', 'checks-failed', 'changes-requested']);
const WORKS: ReadonlySet<Why> = new Set(['checks-running', 'checking-merge']);

/** Why the owner's own pull request is where it is, what weighs most first. */
export function whyMine(m: Mine): Why[] {
  // The owner's own word that it is not ready: nothing about it waits.
  if (m.draft) return ['draft'];
  const stuck: Why[] = [];
  if (m.merges === 'conflicts') stuck.push('conflicts');
  if (m.checks === 'failed') stuck.push('checks-failed');
  if (m.review === 'changes') stuck.push('changes-requested');
  if (stuck.length) return stuck;
  if (m.checks === 'running') return ['checks-running'];
  if (m.merges === 'unknown') return ['checking-merge'];
  if (m.review === 'none' || (m.review === 'unneeded' && m.mayMerge === false)) return ['in-review'];
  if (m.mayMerge === false) return ['for-them'];
  if (m.checks !== 'unread') return ['ready'];
  return [m.review === 'approved' ? 'approved' : 'checks-unread'];
}

export interface Pull {
  pull: Thing;
  whose: 'theirs' | 'mine';
  why: Why[];
  tone: 'needs-you' | 'working' | 'quiet';
  /** The owner said «Not now», and nothing says that it changed since. */
  held: boolean;
  /** It would wait, but for that. */
  later: boolean;
  /** GitHub said all that `why` is made from. If not, it may be as it was. */
  sure: boolean;
}

/** How it is now: when it last changed, and why it waits. */
export const markOf = (p: Pick<Pull, 'pull' | 'why'>): string => [p.pull.at, ...p.why].join(' ');

/** Whether it is as the owner left it (`mark`). What a read could not say has not changed; what it did say, and is new, has. */
export function asLeft(mark: string, p: Pick<Pull, 'pull' | 'why' | 'sure'>): boolean {
  const [at, ...noted] = mark.split(' ');
  return mark === markOf(p) || (!p.sure && at === p.pull.at && p.why.every((w) => !STUCK.has(w) || noted.includes(w)));
}

/**
 * Every open pull request that was read: what waits first, the oldest of it on top, then the newest of the rest. `elsewhere`:
 * another card of the owner's has it.
 */
export function pulls(data: Data, elsewhere: (id: string) => boolean = () => false): Pull[] {
  const one = (pull: Thing, whose: Pull['whose'], is: Why[], sure: boolean): Pull => {
    const why: Why[] = elsewhere(pull.id) ? ['other-card'] : is;
    const waits = why.some((w) => WAITS.has(w));
    const quiet = data.later[pull.id], held = quiet !== undefined && asLeft(quiet, { pull, why, sure }), later = waits && held;
    return { pull, whose, why, held, later, sure, tone: waits && !later ? 'needs-you' : why.some((w) => WORKS.has(w)) ? 'working' : 'quiet' };
  };
  const rank = { 'needs-you': 0, working: 1, quiet: 2 };
  const age = (a: Pull, b: Pull) => (Date.parse(a.pull.at) - Date.parse(b.pull.at)) * (a.tone === 'needs-you' ? 1 : -1);
  return [
    ...(data.asked?.items ?? []).map((p) => one(p, 'theirs', [p.direct ? 'review' : 'team-review'], true)),
    ...(data.mine?.items ?? []).map((m) => one(m, 'mine', whyMine(m), m.merges !== 'unknown' && m.checks !== 'unread')),
  ].sort((a, b) => rank[a.tone] - rank[b.tone] || age(a, b) || a.pull.id.localeCompare(b.pull.id));
}

const whole = (l: { items: unknown[]; total: number } | null): boolean => l !== null && l.items.length >= l.total;

/** Something that could wait for the owner was not read: «nothing waits» would be a guess, and what is absent may be there. */
export const unsure = (d: Read): boolean =>
  !whole(d.asked) || !whole(d.mine) || d.partial || d.sso || (d.mine?.items ?? []).some((m) => m.checks === 'unread' && !m.draft);

/**
 * GitHub works out whether a pull request merges only when somebody asks, and says «unknown» meanwhile: until it knows,
 * what it last said stands, or a conflict would leave the owner's list and come back at every push to the base.
 */
export function settled(read: Read, before: Data | null): Read {
  if (!read.mine || !before?.mine) return read;
  const was = new Map(before.mine.items.map((m) => [m.id, m.merges]));
  return { ...read, mine: { ...read.mine, items: read.mine.items.map((m) => (m.merges === 'unknown' ? { ...m, merges: was.get(m.id) ?? 'unknown' } : m)) } };
}
