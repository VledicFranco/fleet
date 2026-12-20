// An account's card, and what Lysica may know of it, drawn from the model alone. Pure. A title and who wrote it are other
// people's words; the line under it, the headline and the coverage are this file's.
import { plain, wholeOf, type Connection } from '@fleet/plugin-kit';
import type { CardBlock, CardDraft, CardItem, Tone } from '@fleet/protocol';
import { pulls, unsure, type Data, type Pull, type Thing, type Why } from './model.ts';

/** As many as a card's list holds, so that all that waits is in the tray. */
const MAX_PULLS = 50;
const MAX_ISSUES = 20;

const SAYS: Record<Why, string> = {
  review: 'Wants your review', 'team-review': 'Wants a review from a team of yours',
  conflicts: 'Has conflicts', 'checks-failed': 'Checks failed', 'changes-requested': 'Changes requested', ready: 'Ready to merge',
  approved: 'Approved, but its checks could not be read', 'checks-running': 'Checks running',
  'checking-merge': 'GitHub is still checking that it merges', 'checks-unread': 'Its checks could not be read', 'in-review': 'Not approved yet',
  'for-them': 'Approved, for them to merge', draft: 'Draft',
  'other-card': 'On another of your GitHub cards',
};
const ICONS: Record<Why, string> = {
  review: 'eye', 'team-review': 'eye', conflicts: 'swap', 'checks-failed': 'alert', 'changes-requested': 'chat', ready: 'check',
  approved: 'check', 'checks-running': 'clock', 'checking-merge': 'clock', 'checks-unread': 'git', 'in-review': 'git', 'for-them': 'git', draft: 'git',
  'other-card': 'git',
};
/** The headline's words for `n` whose first reason is this one, in this order. */
const COUNTS: ReadonlyArray<[Why, (n: number) => string]> = [
  ['review', (n) => `${n} ${n === 1 ? 'review' : 'reviews'} to do`], ['conflicts', (n) => `${n} with conflicts`],
  ['checks-failed', (n) => `${n} with failed checks`], ['changes-requested', (n) => `${n} with changes requested`],
  ['ready', (n) => `${n} ready to merge`], ['approved', (n) => `${n} approved`],
];

const place = (t: Thing): string => `${t.repo}${t.repo ? ' ' : ''}#${t.number}`;

function pullItem(p: Pull): CardItem {
  const { pull, why, later, tone } = p;
  const says = why.map((w, i) => (i ? SAYS[w].toLowerCase() : SAYS[w])).join(', ');
  const actions = [
    ...(tone === 'needs-you' ? [{ id: 'not-now', label: 'Not now', icon: 'clock' }] : []),
    ...(later ? [{ id: 'back', label: 'Wait for me again', icon: 'eye' }] : []),
  ];
  return {
    id: pull.id, title: pull.title || 'A pull request without a title', ...(p.whose === 'theirs' && pull.author ? { who: pull.author } : {}),
    detail: `${later ? 'Not now. ' : ''}${says} · ${place(pull)}`, at: pull.at, tone, icon: ICONS[why[0]],
    ...(pull.url ? { href: pull.url } : {}), ...(actions.length ? { actions } : {}),
  };
}

const issueItem = (t: Thing): CardItem => ({
  id: t.id, title: t.title || 'An issue without a title', ...(t.author ? { who: t.author } : {}), detail: place(t), at: t.at, tone: 'quiet',
  ...(t.url ? { href: t.url } : {}),
});

function headline(waiting: readonly Pull[], tone: Tone): string {
  if (tone === 'unknown') return 'Some of it could not be read';
  if (tone !== 'needs-you') return tone === 'working' ? 'Nothing waits for you, GitHub is still checking' : 'Nothing waits for you';
  return COUNTS.flatMap(([why, say]) => { const n = waiting.filter((p) => p.why[0] === why).length; return n ? [say(n)] : []; }).join(', ');
}

/** What could not be read: a token for Lysica, and words for the owner, where the counts do not say it already («50 of 90»). */
function gaps(d: Data): Array<{ token: string; words: string }> {
  const checks = d.mine?.items.filter((m) => m.checks === 'unread').length ?? 0;
  const all: Array<[boolean, string, string]> = [
    [d.asked === null, 'reviews', 'the reviews asked of you'], [d.mine === null, 'pull-requests', 'your pull requests'],
    [d.issues === null, 'issues', 'your issues'], [checks > 0, 'checks', `the checks of ${checks} of your pull requests`],
    [[d.asked, d.mine, d.issues].some((l) => l && l.total > l.items.length), 'some-items', ''],
    [d.sso, 'single-sign-on', 'organizations where this token has no single sign-on'], [d.partial, 'some-details', 'some details'],
  ];
  return all.flatMap(([missing, token, words]) => (missing ? [{ token, words }] : []));
}

function coverage(d: Data): string {
  const read: string[] = [];
  const count = (l: { items: unknown[]; total: number } | null, one: string, many: string) => {
    if (l) read.push(`${l.total > l.items.length ? `${l.items.length} of ` : ''}${l.total} ${l.total === 1 ? one : many}`);
  };
  count(d.asked, 'review asked of you', 'reviews asked of you');
  count(d.mine, 'open pull request of yours', 'open pull requests of yours');
  count(d.issues, 'issue', 'issues');
  const missing = gaps(d).flatMap((g) => g.words || []).join(', ');
  return plain(`What this token reaches${d.login ? ` as ${d.login}` : ''}: ${read.join(', ')}${missing ? `. Not read: ${missing}` : ''}`, 300);
}

type Accounts = ReadonlyArray<Connection<unknown, Data>>;

/**
 * Each connection's pull requests. A fine-grained token also reads everything public, so two of one login find the same
 * pull request: it waits once, on the first card that is read now and was
 * told all about it, or where the owner said «Not now».
 */
function pullsOf(all: Accounts): Map<string, Pull[]> {
  const shown = new Set<string>();
  return new Map(all.map(({ instance, data, health }) => {
    const list = data ? pulls(data, (id) => shown.has(`${data.login} ${id}`)) : [];
    if (data?.login && health === 'ok') for (const p of list.slice(0, MAX_PULLS)) if (p.sure || p.held) shown.add(`${data.login} ${p.pull.id}`);
    return [instance, list];
  }));
}

/** One card for each connection. */
export function cardsOf(all: Accounts): CardDraft[] {
  const lists = pullsOf(all);
  return all.map((c) => cardOf(c, lists.get(c.instance)!));
}

/** What waits, the rest that is open, and the issues. */
function cardOf(c: Connection<unknown, Data>, all: readonly Pull[]): CardDraft {
  const d = c.data;
  const card = { id: 'waiting', instance: c.instance, title: c.title, icon: 'git', size: 'm' as const };
  if (!d) return { ...card, tone: 'unknown', blocks: [] };
  const waiting = all.filter((p) => p.tone === 'needs-you');
  const tone: Tone = waiting.length ? 'needs-you' : unsure(d) ? 'unknown' : all.some((p) => p.tone === 'working') ? 'working' : 'quiet';
  const count = (label: string, l: { total: number } | null) => ({ label, value: l ? String(l.total) : '?', ...(l ? {} : { tone: 'unknown' as const }) });
  const list = (title: string, items: CardItem[], total: number): CardBlock[] =>
    (total ? [{ type: 'list', title, items, ...(total > items.length ? { more: total - items.length } : {}) }] : []);
  return {
    ...card, tone, headline: headline(waiting, tone), coverage: coverage(d),
    blocks: [
      ...list('Pull requests', all.slice(0, MAX_PULLS).map(pullItem), (d.asked?.total ?? 0) + (d.mine?.total ?? 0)),
      ...list('Issues assigned to you', (d.issues?.items ?? []).slice(0, MAX_ISSUES).map(issueItem), d.issues?.total ?? 0),
      { type: 'stats', stats: [
        { label: 'Waiting', value: String(waiting.length), ...(waiting.length ? { tone: 'needs-you' as const } : {}) },
        count('Reviews', d.asked), count('Your pull requests', d.mine), count('Issues', d.issues),
      ] },
    ],
  };
}

/** For Lysica: ids, reasons and counts as facts, and apart from them, by connection, what people named things. */
export function waitingFor(all: Accounts): { facts: unknown; words: Record<string, unknown> } {
  const facts: Record<string, unknown> = {}, words: Record<string, unknown> = {};
  const lists = pullsOf(all);
  const fact = (p: Pull) => ({ id: p.pull.id, why: p.why, whose: p.whose, changed: p.pull.at, ...(p.later ? { notNow: true } : {}) });
  for (const c of all) {
    const d = c.data;
    if (!d) { facts[c.instance] = { read: false, ...wholeOf(c, false) }; continue; }
    const every = lists.get(c.instance)!, list = every.slice(0, MAX_PULLS), issues = (d.issues?.items ?? []).slice(0, MAX_ISSUES);
    const notRead = gaps(d).map((g) => g.token);
    facts[c.instance] = {
      read: true, ...wholeOf(c, !notRead.length), notRead,
      reviews: d.asked?.total ?? null, pullRequests: d.mine?.total ?? null, assignedIssues: d.issues?.total ?? null,
      waits: every.filter((p) => p.tone === 'needs-you').length,
      waiting: list.filter((p) => p.tone === 'needs-you').map(fact), others: list.filter((p) => p.tone !== 'needs-you').map(fact),
      issues: issues.map((i) => ({ id: i.id, changed: i.at })),
    };
    const named = (t: Thing) => [t.id, { title: t.title, where: place(t), by: t.author || null, link: t.url || null }];
    words[c.instance] = Object.fromEntries([...list.map((p) => p.pull), ...issues].map(named));
  }
  return { facts, words };
}
