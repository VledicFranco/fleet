// What waits for the owner, as decision cards (docs/vision.md, the «Decide» test; UX.md rule 2): one shape for a
// permission, a folder's trust, an account out of usage or logged out, a setup screen, Lysica's suggestions, a task whose
// check is the owner, and what the plugins found in the owner's calendars and chats. Each card says who asks, what, what
// each answer does, and carries its answers. Everything that waits is here and nowhere else counted: the canvas can be
// panned away from a card, the tray cannot. Pure but for the commander's name in Fleet's own words (a memo of the cards
// depends on it): the view runs the answers.
import type { AccountInfo, CardAction, PluginState, SessionInfo, TaskInfo } from '@fleet/protocol';
import { named, type Press } from '../data/index.ts';
import { accountTone, attention, cardPath, sessionPath, shortPath, taskTone, troubleOf, waits, type Fix, type Waits } from '../kit/index.ts';

/** What an answer does; the view maps each to one hub call. `go` only opens a panel, `link` a page elsewhere. */
export type Answer = 'approve' | 'deny' | 'trust' | 'handoff' | 'confirm' | 'reject' | 'login' | 'press' | 'mend' | 'link' | 'go';

export interface Option {
  answer: Answer;
  /** Says the outcome, never a bare "Yes". */
  label: string;
  primary?: boolean;
  testId: string;
  icon?: string;
  /** Asked before it runs, when it cannot be undone. */
  confirm?: string;
  to?: string; href?: string; press?: Press; fix?: Fix;
}

export interface Decision {
  /** One thing that waits: the next question of the same session is another. */
  key: string;
  kind: 'permission' | 'trust' | 'gate' | 'limited' | 'account' | 'suggestion' | 'task' | 'connection' | 'plugin';
  /** The session, task, account or person that asks. */
  who: string;
  /** May be another person's words: plain text, always. */
  what: string;
  /** What a model made of it: drawn apart, and marked. */
  gist?: string;
  /** What the answers do, in one sentence. Null when there is nothing to say: opening, or the plugin's own buttons. */
  effect: string | null;
  options: Option[];
  icon?: string;
  /** The account it comes from. */
  from?: string;
  at?: string; until?: string;
  /** The permission that is asked for, word for word. */
  asked?: SessionInfo['pendingPermission'];
  sessionId?: string; taskId?: number; accountId?: string; connectionId?: string;
  testId: string;
}

const EFFECT = {
  permission: 'Approve allows this one call; Deny refuses it.',
  trust: 'Trust lets Claude Code read this folder and run its project settings. Say yes only for code you know.',
  limited: 'Switching continues the same conversation on another of your accounts.',
  task: 'This task is done only when you say so. Confirm marks it solved; Reject ends it unsolved.',
} as const;

const SESSION_OPTIONS: Record<'permission' | 'trust' | 'limited', Option[]> = {
  permission: [
    { answer: 'approve', label: 'Approve', primary: true, testId: 'quick-approve' },
    { answer: 'deny', label: 'Deny', testId: 'quick-deny' },
  ],
  trust: [{ answer: 'trust', label: 'Trust folder', primary: true, testId: 'quick-trust' }],
  limited: [{ answer: 'handoff', label: 'Switch account', primary: true, testId: 'quick-handoff' }],
};

const open = (to: string, label = 'Open'): Option => ({ answer: 'go', label, to, testId: 'need-open' });

/** Blocked agents first (the most expensive state), then what Fleet itself needs, then tasks and suggestions, then the owner's own news. */
const RANK: Record<Decision['kind'], number> = { permission: 0, limited: 1, trust: 2, gate: 3, account: 4, task: 5, suggestion: 6, connection: 7, plugin: 8 };
/** So one full inbox never hides another: the rest of a card's items are behind one line that opens it. */
const PER_CARD = 3;

export interface Asks {
  /** The computers that answer: what waits on any other cannot be answered from here, and is left out until it is back. */
  online: ReadonlySet<string>;
  /** The live ones, Lysica included (logins are left out by `attention`). */
  sessions: SessionInfo[];
  /** Lysica's waiting suggestions, by session. */
  suggestions: ReadonlyMap<string, number>;
  tasks: TaskInfo[];
  accounts?: AccountInfo[];
  /** Sessions open to log an account in. */
  logins?: SessionInfo[];
  plugins?: PluginState[];
}

/** The order the tray shows them in: by kind, then the one with the nearest end, then the oldest. */
const order = (a: Decision, b: Decision) => RANK[a.kind] - RANK[b.kind]
  || (a.until ?? '9').localeCompare(b.until ?? '9') || (a.at ?? '').localeCompare(b.at ?? '');

export function decisions({ online, sessions, suggestions, tasks, accounts = [], logins = [], plugins = [] }: Asks): Decision[] {
  const out: Decision[] = [];
  for (const s of sessions) {
    const why = attention(s, suggestions.get(s.id) ?? 0, online.has(s.nodeId));
    if (!why) continue;
    const answerable = why.kind === 'permission' || why.kind === 'trust' || why.kind === 'limited' ? why.kind : null;
    // When it began to wait: what is last heard of it moves with everything on its screen. A node of an older release says neither.
    const since = (why.kind === 'permission' ? s.pendingPermission?.at : undefined) ?? s.stateAt ?? s.createdAt;
    out.push({
      // Her session keeps the name Lysica whatever persona commands (ADR-023): the card says who asks by the name she goes by;
      // another supervisor session (one left by an older release) keeps its own.
      key: `s-${s.id}:${why.kind}:${since}`, kind: why.kind, who: s.role === 'supervisor' ? named(s.name) : s.name, what: why.text, at: since,
      effect: answerable ? EFFECT[answerable] : null,
      options: answerable ? [...SESSION_OPTIONS[answerable], open(sessionPath(s.id))] : [{ ...open(sessionPath(s.id)), primary: true }],
      sessionId: s.id, testId: `need-${s.name}`, ...(answerable === 'permission' ? { asked: s.pendingPermission } : {}),
    });
  }
  for (const a of accounts) {
    if (accountTone(a, online.has(a.nodeId)) !== 'needs-you') continue;
    const login = logins.find((s) => s.accountId === a.id);
    out.push({
      key: `a-${a.id}`, kind: 'account', who: a.name, what: 'is not logged in to Claude', effect: null, accountId: a.id, testId: `need-account-${a.name}`,
      options: [login ? { ...open(sessionPath(login.id), 'Continue login'), primary: true } : { answer: 'login', label: 'Log in', primary: true, testId: 'need-login' }],
    });
  }
  for (const t of tasks) {
    if (taskTone(t, online.has(t.nodeId)) !== 'needs-you') continue;
    out.push({
      key: `t-${t.id}`, kind: 'task', who: 'Task', what: t.objective, at: t.updatedAt,
      effect: `In ${shortPath(t.cwd)}, try ${t.attempts}/${t.maxAttempts}. ${EFFECT.task}`,
      options: [
        { answer: 'confirm', label: 'Confirm', primary: true, testId: 'task-confirm' },
        { answer: 'reject', label: 'Reject', testId: 'task-reject' },
        ...(t.sessionId ? [open(sessionPath(t.sessionId), 'Worker')] : []),
      ],
      ...(t.sessionId ? { sessionId: t.sessionId } : {}), taskId: t.id, testId: 'decision-task',
    });
  }
  const waiting = waits(plugins);
  for (const p of plugins) {
    for (const instance of p.instances) {
      const trouble = troubleOf(p, instance);
      // A card that waits as a whole says what is wrong with its account itself.
      if (trouble?.tone !== 'needs-you' || !trouble.fix || waiting.some((w) => !w.item && w.card.instance === instance.id)) continue;
      out.push({
        key: `c-${instance.id}`, kind: 'connection', who: instance.title, what: trouble.says, effect: null, icon: p.info?.icon, connectionId: instance.id,
        options: [{ answer: 'mend', label: trouble.label, primary: true, fix: trouble.fix, testId: 'need-mend' }], testId: `need-connection-${instance.title}`,
      });
    }
  }
  /** Behind the last item a card shows: the line for the rest of them. */
  const rest = new Map<string, Decision>();
  for (const all of Map.groupBy(waiting, (w) => w.card).values()) {
    const items = all.map(fromPlugin).sort(order);
    const shown = items.length > PER_CARD + 1 ? items.slice(0, PER_CARD) : items;
    out.push(...shown);
    if (shown.length === items.length) continue;
    const { plugin, card } = all[0], last = shown[PER_CARD - 1];
    rest.set(last.key, {
      key: `${last.key}-more`, kind: 'plugin', who: card.title, what: `${items.length - shown.length} more`, effect: null, icon: card.icon ?? plugin.info?.icon,
      options: [{ ...open(cardPath(plugin.id, card.instance, card.id)), primary: true }], testId: 'need-more',
    });
  }
  return out.sort(order).flatMap((d) => { const more = rest.get(d.key); return more ? [d, more] : [d]; });
}

/** How many things wait: a line that stands for several counts as many. */
export const waitingCount = (all: readonly Decision[], plugins: readonly PluginState[]): number => all.filter((d) => d.kind !== 'plugin').length + waits(plugins).length;

function fromPlugin({ plugin, card, item }: Waits): Decision {
  const instance = item?.instance ?? card.instance;
  const to = cardPath(plugin.id, card.instance, card.id);
  const option = (a: CardAction): Option => ({
    label: a.label, icon: a.icon, primary: a.primary, testId: `need-${a.id}`,
    ...(a.href ? { answer: 'link', href: a.href }
      : { answer: 'press', confirm: a.confirm, press: { plugin: plugin.id, instance: card.instance ?? null, card: card.id, item: item?.id ?? null, action: a.id, at: card.at } }),
  });
  // All of them: a choice with one answer left out is another question.
  const own = (item ? item.actions ?? [] : card.actions ?? []).map(option);
  return {
    key: `p-${plugin.id}:${card.instance ?? ''}:${card.id}:${item?.id ?? ''}`, kind: 'plugin', icon: item?.icon ?? card.icon ?? plugin.info?.icon,
    who: item?.title ?? card.title, what: item ? [item.who, item.detail].filter(Boolean).join(': ') : card.headline ?? '', gist: item?.gist, effect: null,
    from: plugin.instances.find((i) => i.id === instance)?.title, at: item?.at, until: item?.until, connectionId: instance,
    options: [...(item?.href ? [{ answer: 'link' as const, label: 'Open it', href: item.href, icon: 'open', primary: !own.some((x) => x.primary), testId: 'need-link' }] : []), ...own, { ...open(to, 'Card'), primary: !item?.href && !own.some((x) => x.primary) }],
    testId: `need-${plugin.id}`,
  };
}
