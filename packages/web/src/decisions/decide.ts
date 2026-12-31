// What waits for the owner, as decision cards (docs/vision.md, the «Decide» test; UX.md rule 2): one shape for the hub's
// own decision cards (H-9: whoever asked, with each option's cost, the recommendation and the undo line), a permission, a folder's trust, an account out of usage, logged out or refused for its plan, a setup screen, Lysica's suggestions, a task whose
// check is the owner, and what the plugins found in the owner's calendars and chats. Last, behind all that waits and counted by nothing,
// a rule the owner may make of an answer they gave (H-10). Each card says who asks, what, what
// each answer does, and carries its answers. Everything that waits is here and nowhere else counted: the canvas can be
// panned away from a card, the tray cannot. Pure but for the commander's name in Fleet's own words and the time, by which a
// limit is over (a memo of the cards depends on both): the view runs the answers.
import type { AccountInfo, CardAction, DecisionCard, OutsideWords, PluginState, RuleOffer, SessionInfo, TaskInfo, WorkerStep } from '@fleet/protocol';
import { isHerSession, named, sessionName, type Press } from '../data/index.ts';
import { accountRefused, accountTone, attention, cardPath, CHOOSE_THERE, choosing, DISMISS, gateIcon, instanceOf, planTrouble, sessionPath, shortPath, stuckOnUsage, taskTone, troubleOf, waits, wrote, type Fix, type Waits } from '../kit/index.ts';

/** What an answer does; the view maps each to one hub call. `go` only opens a panel, `link` a page elsewhere. */
export type Answer = 'card' | 'approve' | 'deny' | 'trust' | 'handoff' | 'confirm' | 'reject' | 'login' | 'press' | 'mend' | 'link' | 'go' | 'rule' | 'no-rule';

export interface Option {
  answer: Answer;
  /** Says the outcome, never a bare "Yes". */
  label: string;
  primary?: boolean;
  /** What choosing it costs, said beside it (a decision card's option). */
  cost?: string;
  /** The one its asker recommends: said in words too, not by colour alone. */
  recommended?: boolean;
  /** A decision card's answer: which card, which option. */
  card?: { id: string; option: string };
  /** The rule that is granted, by the words the owner reads here: the hub takes a yes to no others. */
  rule?: { id: string; words: string };
  testId: string;
  icon?: string;
  /** Asked before it runs, when it cannot be undone. */
  confirm?: string;
  to?: string; href?: string; press?: Press; fix?: Fix;
}

export interface Decision {
  /** One thing that waits: the next question of the same session is another. */
  key: string;
  kind: 'card' | 'permission' | 'trust' | 'gate' | 'limited' | 'account' | 'suggestion' | 'task' | 'connection' | 'plugin' | 'rule';
  /** The session, task, account or person that asks. */
  who: string;
  /** May be another person's words: plain text, always. */
  what: string;
  /** What a model made of it: drawn apart, and marked. */
  gist?: string;
  /** Why it is asked now (a decision card's): the asker's words, plain text. */
  why?: string;
  /** What somebody outside wrote, quoted on a decision card: drawn apart, with who wrote it. */
  outside?: OutsideWords[];
  /** What Fleet takes the owner's yes for, in its own words: a line of its own, so that neither this nor how it is undone is cut for the other. */
  yes?: string;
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
  /** Out of usage where no account can take it on now: the owner can do something about it (`helps`), or it only waits. */
  stuck?: 'helps' | 'waits';
  /** Fleet's own question what should become of a worker that stands still: no work waits for it. */
  still?: true;
  /** A person who wrote (H-22): news and no decision, so it is counted nowhere and nothing of it is amber. */
  quiet?: true;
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

/**
 * The questions somebody put to the owner as decision cards first (H-9: each was asked as one), then blocked agents (the most
 * expensive state), then what Fleet itself needs, then tasks, what should become of a worker that stands still (Fleet's own question, ADR-038) and suggestions, then the owner's own news, then what nothing they can answer now helps (`rank`), and last a rule they are offered, which waits for nothing.
 */
const RANK: Record<Decision['kind'], number> = { card: 0, permission: 1, limited: 2, trust: 3, gate: 4, account: 5, task: 6, suggestion: 7, connection: 8, plugin: 9, rule: 11 };
/** What nothing the owner can answer now helps, perhaps for days, stands behind all that they can. */
const rank = (d: Decision): number => (d.stuck === 'waits' ? RANK.plugin + 1 : d.still ? RANK.task + 0.5 : RANK[d.kind]);
/** Work waits for the owner's answer, or Fleet itself does: it goes before what only tells them something. */
export const holdsUp = (d: Decision): boolean => rank(d) < RANK.suggestion;
/** So one full inbox never hides another: the rest of a card's items are behind one line that opens it. */
const PER_CARD = 3;

export interface Asks {
  /** The computers that answer: what waits on any other cannot be answered from here, and is left out until it is back. */
  online: ReadonlySet<string>;
  /** The live ones, Lysica included (logins are left out by `attention`). */
  sessions: SessionInfo[];
  /** Every session the page has, ended ones too: a card names its asker as it goes by now, her own by the commander's,
   * also while she restarts, and one out of usage counts what its account ran into since (required, so that no caller leaves it out). Right after a hub restarts, before the computers
   * say what runs, the page has none: a card names its asker as it was asked, one of hers by the commander's name. */
  everyone: readonly SessionInfo[];
  /** Lysica's waiting suggestions, by session. */
  suggestions: ReadonlyMap<string, number>;
  tasks: TaskInfo[];
  accounts?: AccountInfo[];
  /** Sessions open to log an account in. */
  logins?: SessionInfo[];
  plugins?: PluginState[];
  /** The hub's decision cards (H-9): the open ones are asked here. */
  cards?: DecisionCard[];
  /** The rules the owner is offered (H-10): the hub says which, and until when. */
  offers?: RuleOffer[];
}

/** The order the tray shows them in: by kind, then the one with the nearest end, then the oldest. */
const order = (a: Decision, b: Decision) => rank(a) - rank(b)
  || (a.until ?? '9').localeCompare(b.until ?? '9') || (a.at ?? '').localeCompare(b.at ?? '');

export function decisions({ online, sessions, everyone, suggestions, tasks, accounts = [], logins = [], plugins = [], cards = [], offers = [] }: Asks): Decision[] {
  const out: Decision[] = cards.filter((c) => c.state === 'open').map((c) => fromCard(c, everyone));
  for (const s of sessions) {
    // A session's own decision card is in the tray as itself (above): here only what it asks on its screen.
    const why = attention(s, suggestions.get(s.id) ?? 0, online.has(s.nodeId));
    if (!why) continue;
    const stuck = why.kind === 'limited' ? stuckOnUsage(s, accounts, everyone) : null, own = accounts.find((a) => a.id === s.accountId);
    // What it waits for is what its account waits for, which is asked once (below), however many of its sessions stopped.
    if (stuck && own && accountRefused(own)) continue;
    const answerable = why.kind === 'permission' || why.kind === 'trust' || (why.kind === 'limited' && stuck === null) ? why.kind : null;
    const chooses = why.kind === 'permission' && choosing(s);
    // When it began to wait: what is last heard of it moves with everything on its screen. A node of an older release says neither.
    const since = (why.kind === 'permission' ? s.pendingPermission?.seenAt ?? s.pendingPermission?.at : undefined) ?? s.stateAt ?? s.createdAt;
    out.push({
      // Her session keeps the name Lysica whatever persona commands (ADR-023): her card says who asks by the name she goes by.
      key: `s-${s.id}:${why.kind}:${since}`, kind: why.kind, who: sessionName(s), what: why.text, at: since, ...(why.kind === 'gate' ? { icon: gateIcon(s) } : {}),
      effect: chooses ? CHOOSE_THERE : answerable ? EFFECT[answerable] : stuck?.says ?? null,
      options: chooses ? [{ ...open(sessionPath(s.id), 'Open the terminal'), primary: true, icon: 'terminal' }, { answer: 'deny', label: DISMISS, testId: 'quick-dismiss' }]
        : answerable ? [...SESSION_OPTIONS[answerable], open(sessionPath(s.id))]
        : stuck?.logIn ? [{ answer: 'login', label: `Log in to ${stuck.logIn.name}`, primary: true, testId: 'need-login' }, open(sessionPath(s.id))]
          : stuck && !stuck.goOn ? [{ ...open('/accounts', 'Claude accounts'), primary: true, testId: 'need-accounts' }, open(sessionPath(s.id))]
            : [{ ...open(sessionPath(s.id)), primary: true }],
      sessionId: s.id, testId: `need-${s.name}`, ...(answerable === 'permission' ? { asked: s.pendingPermission } : {}),
      ...(stuck ? { stuck: stuck.goOn || stuck.logIn ? 'helps' : 'waits' } : {}), ...(stuck?.logIn ? { accountId: stuck.logIn.id } : {}),
    });
  }
  for (const a of accounts) {
    if (accountTone(a, online.has(a.nodeId)) !== 'needs-you') continue;
    if (accountRefused(a)) {
      const { says, pay } = planTrouble(a);
      out.push({
        key: `a-${a.id}:plan`, kind: 'account', who: a.name, what: `cannot be used: ${says}`, accountId: a.id, testId: `need-account-${a.name}`,
        effect: 'Only you can mend that, on Claude\'s own page. Fleet takes the account back once a check reads its usage: mostly within an hour, or sooner with «Check usage», which says so where it has to wait.',
        options: [{ answer: 'link', label: 'Open billing', href: pay, icon: 'open', primary: true, testId: 'need-billing' }, { ...open('/accounts', 'Claude accounts'), testId: 'need-accounts' }],
      });
      continue;
    }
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
  const rest = new Map<string, Decision>();
  out.push(...byCard(waiting, rest), ...offers.map(fromOffer));
  return inOrder(out, rest);
}

/** A card's items as the tray lists them: its first ones. `rest`: behind the last of them, the line for the others, which opens the card. */
function byCard(waiting: readonly Waits[], rest: Map<string, Decision>, quiet = false): Decision[] {
  return [...Map.groupBy(waiting, (w) => w.card).values()].flatMap((all) => {
    const items = all.map((w) => fromPlugin(w, quiet)).sort(order);
    const shown = items.length > PER_CARD + 1 ? items.slice(0, PER_CARD) : items;
    if (shown.length === items.length) return shown;
    const { plugin, card } = all[0], last = shown[PER_CARD - 1];
    rest.set(last.key, {
      key: `${last.key}-more`, kind: 'plugin', who: card.title, what: `${items.length - shown.length} more`, effect: null, icon: card.icon ?? plugin.info?.icon,
      options: [{ ...open(cardPath(plugin.id, card.instance, card.id)), primary: true }], testId: 'need-more', ...(quiet ? { quiet: true as const } : {}),
    });
    return shown;
  });
}
const inOrder = (all: Decision[], rest: ReadonlyMap<string, Decision>): Decision[] => all.sort(order).flatMap((d) => { const more = rest.get(d.key); return more ? [d, more] : [d]; });

/** How many of the people who wrote the tray's line names. */
const NAMED = 4;
/** `says`: how many they are. `old`: of a connection that is not read now: the line is from when it was last read. `names`: at most four of them. `messages`: what they wrote, with its answers, as the tray lists a card's items. */
export interface People { says: string; old: boolean; names: string[]; messages: Decision[] }
/**
 * The people who wrote and wait for an answer (H-22, kit `wrote`): news and no decision, so the tray counts none of them and
 * says them on one quiet line, its last. Whoever wrote in two chats is one person, by their name: who wrote last in a group, else the chat's
 * own. One whose name is not known (`unnamed`) is a person of their own, as each line a full list left out, and is named nowhere. Of a
 * connection that is not read now (its card says «When last read»), the line is `old`: it must not be read as now. Null: nobody wrote.
 */
export function people(plugins: readonly PluginState[]): People | null {
  const { items, more } = wrote(plugins);
  if (!items.length) return null;
  const names = [...new Set(items.filter((w) => !w.item!.unnamed).map((w) => w.item!.who || w.item!.title))], rest = new Map<string, Decision>();
  const count = names.length + items.filter((w) => w.item!.unnamed).length + more;
  const old = items.some((w) => { const i = instanceOf(w.plugin, w.item!.instance ?? w.card.instance); return i !== null && i.health !== 'ok'; });
  return { says: `${count} ${count === 1 ? 'person' : 'people'} wrote`, old, names: names.slice(0, NAMED), messages: inOrder(byCard(items, rest, true), rest) };
}

/** The session that asks by a card, as the page has it. While it has none of it, as when she is not running, what the card says: one made with the supervisor's credential is hers (V-8). Null: nobody's, Fleet asks. */
const askerOf = (c: DecisionCard, sessions: readonly SessionInfo[]): { role: string; name: string } | null =>
  (c.asker.kind !== 'session' ? null : sessions.find((x) => x.id === c.asker.sessionId) ?? { role: c.by === 'supervisor' ? 'supervisor' : 'worker', name: c.asker.name });
/** Whether a card is Lysica's own, whichever session of hers asked it. */
export const isHers = (c: DecisionCard, sessions: readonly SessionInfo[]): boolean => { const asks = askerOf(c, sessions); return asks !== null && isHerSession(asks); };

/**
 * A decision card as the tray asks it: its question, why, what each option costs (the recommended one first in tone and
 * said so), and how it is undone. It is answered on the hub, whatever computer its asker is on. Every word is the asker's,
 * or quoted from outside, and drawn as plain text.
 */
/** What Fleet takes the owner's yes for, in its own words: they read which worker, and to what (ADR-038). */
const STEP: Record<WorkerStep, (name: string, chooses: boolean) => string> = {
  'go-on': (n) => `having ${n} go on`, answer: (n, chooses) => `answering ${n}'s ${chooses ? '' : 'permission '}question`, handoff: (n) => `moving ${n} to another account`, end: (n) => `ending ${n}`, leave: (n) => `leaving ${n} as it is`,
};
function yesTo(c: DecisionCard, sessions: readonly SessionInfo[]): string {
  const w = c.worker, s = w && sessions.find((x) => x.id === w.session), yes = w && c.options.find((o) => o.id === w.option);
  return w && yes ? `«${yes.label}» is your yes to ${STEP[w.step](s ? sessionName(s) : 'a worker that is gone', !!s && choosing(s))}.` : '';
}

// Who asks: the session by the name it goes by now, else as it was asked; her own by the commander's, as everywhere. Opening it leads to that
// session, and one of hers to her conversation, where it is answered too (H-21).
function fromCard(c: DecisionCard, sessions: readonly SessionInfo[]): Decision {
  const session = c.asker.kind === 'session' ? c.asker.sessionId : undefined, asks = askerOf(c, sessions);
  const yes = yesTo(c, sessions), about = c.worker && !session ? sessions.find((x) => x.id === c.worker!.session) : undefined;
  return {
    key: `card-${c.id}`, kind: 'card', who: asks ? sessionName(asks) : 'Fleet',
    what: c.what, why: c.why, effect: `Undo: ${c.undo}`, at: c.createdAt, until: c.until, ...(c.outside?.length ? { outside: c.outside } : {}),
    options: [
      ...c.options.map((o): Option => ({ answer: 'card', label: o.label, cost: o.cost, primary: o.id === c.recommend, recommended: o.id === c.recommend, card: { id: c.id, option: o.id }, testId: `card-option-${o.id}` })),
      ...(session ? [open(asks && isHerSession(asks) ? '/lysica' : sessionPath(session))] : []),
      ...(about ? [open(sessionPath(about.id))] : []),
    ],
    ...(yes ? { yes } : {}), ...(c.by === 'system' && c.asker.kind === 'owner' && c.worker ? { still: true as const } : {}),
    ...(session ? { sessionId: session } : {}), testId: 'decision-card',
  };
}

/** A rule in the words the hub made of the owner's answer. */
const fromOffer = (o: RuleOffer): Decision => ({
  key: `rule-${o.id}`, kind: 'rule', who: named('A rule for Lysica?'), what: o.words, until: o.until, testId: 'decision-rule',
  effect: named('You can take it back at any time: tell Lysica, or do it on her own tab.'),
  options: [
    { answer: 'rule', label: 'Make it a rule', primary: true, rule: { id: o.id, words: o.words }, testId: 'rule-grant' },
    { answer: 'no-rule', label: 'Not now', rule: { id: o.id, words: o.words }, testId: 'rule-decline' },
  ],
});

/** How many things wait: a line that stands for several counts as many, a rule that is offered as none. */
export const waitingCount = (all: readonly Decision[], plugins: readonly PluginState[]): number => all.filter((d) => d.kind !== 'plugin' && d.kind !== 'rule').length + waits(plugins).length;

function fromPlugin({ plugin, card, item }: Waits, quiet = false): Decision {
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
    testId: `need-${plugin.id}`, ...(quiet ? { quiet: true as const } : {}),
  };
}
