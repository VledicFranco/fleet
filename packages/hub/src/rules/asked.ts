// What the hub writes down (the audit log, the registry it keeps for a restart) of a permission that is asked for: the node's
// `brief`, which never holds the values given to a tool Fleet does not know (one can be a password typed into a page, ADR-010
// §4). The whole question is for whoever answers it, and stays in memory. And which answer of the supervisor's it takes while a
// question waits: only one to the question she was shown (A-3, ADR-024). And which keys, prompts and handoffs of hers it sends on at all, by what the
// session's node last told it shows (A-23, ADR-029): the table is @fleet/protocol's (hers.ts), which the node reads again with its screen as it types.
import { asksToChoose, CHOOSE_THERE, KEYS, sameQuestion, supervisorKeysRefusal, supervisorPromptRefusal, supervisorWordsRefusal, type Actor, type Asked, type NodeInfo, type SessionInfo, type Showing } from '@fleet/protocol';

/** A node of an older release sends no brief, and its summary holds no such values. */
export const writtenDown = (p: Asked): Asked => ({ tool: p.tool, summary: p.brief ?? p.summary, ...(p.always === undefined ? {} : { always: p.always }), ...(p.at ? { at: p.at } : {}) });

/** The choice that is a no: the only answer that allows nothing. */
export const NO_CHOICE = 3;

/** Whether what is typed is the no: Esc alone. With anything beside it, it can be a yes. */
export const keysAreNo = (data: string): boolean => data === KEYS.esc;

const UNREAD = 'Read what it asks with fleet_last_message first, then decide: a yes is taken only to the question that read showed you';

/**
 * Why the hub refuses the supervisor's answer or keys, or null. Her status tells that a question waits and for which tool, never
 * its words (A-3), so while a session waits at a question the hub holds the words of, she says yes only to the one a read that
 * counts last served her of that session (`shown`, api/shown.ts): never to one she was not shown, nor to one asked since.
 * `no`: a no (`NO_CHOICE`, `keysAreNo`), always taken. A question the hub holds no words of no read can show: `keysRefusal` and
 * `answerRefusal` take no yes of hers to it. The owner is never held to it.
 */
export function blindRefusal(actor: Actor, no: boolean, shown: Asked | undefined, s: Pick<SessionInfo, 'pendingPermission'>): string | null {
  return actor !== 'supervisor' || no || !s.pendingPermission || sameQuestion(shown, s.pendingPermission) ? null : UNREAD;
}

const NO_WORDS = 'It asks for a permission whose words its computer has not told: only the owner says yes to it; a no is taken';
const OLDER = 'Its computer runs an older Fleet, which cannot keep the question whether to trust a folder for the owner. That computer updates with a release or, where Fleet runs from a checkout there, when the owner updates it; until then only the owner does this';

type State = Pick<SessionInfo, 'state' | 'gate' | 'pendingPermission'>;
type Guards = Pick<NodeInfo, 'guardsTrust'> | undefined;

/** What it shows, as its node last told: its prompt box is taken to stand at a prompt and at work, as the node looks once more as it types. */
export function showing(s: Pick<SessionInfo, 'state' | 'gate'>): Showing {
  switch (s.state) {
    case 'awaiting-permission': return 'permission';
    case 'gate': return s.gate === 'trust' ? 'trust' : s.gate === 'login' || s.gate === 'onboarding' ? 'setup' : s.gate === 'other' ? 'menu' : 'unknown';
    case 'idle': case 'busy': case 'limited': return 'box';
    case 'spawning': return 'starting';
    case 'exited': return 'ended';
  }
}

/** Why the hub sends none of these keys of the supervisor's, or null. `shown`: as for blindRefusal. */
export function keysRefusal(actor: Actor, data: string, shown: Asked | undefined, s: State, node: Guards): string | null {
  if (actor !== 'supervisor' || keysAreNo(data)) return null;
  const shows = showing(s);
  if (shows === 'permission' && !s.pendingPermission) return NO_WORDS;
  return blindRefusal(actor, false, shown, s) ?? (shows === 'setup' && !node?.guardsTrust ? `It is at a setup screen. ${OLDER}` : supervisorKeysRefusal(shows, data));
}

/** Why nobody's answer is sent on to a question of Claude's own, whose options are its answers, or null: only the no is, on whichever release its node runs. */
export const chooseRefusal = (choice: number, s: Pick<SessionInfo, 'pendingPermission'>): string | null => (asksToChoose(s.pendingPermission) && choice !== NO_CHOICE ? CHOOSE_THERE : null);
/** Whether the no to such a question goes to its node as the bare Esc: on one that does not say that its no to it is that. */
export const escIsNo = (node: Pick<NodeInfo, 'dismissesQuestions'> | undefined): boolean => !node?.dismissesQuestions;

/** Why no answer of hers is sent on, or null: a yes only to a question the hub holds the words of, and which a read showed her. */
export function answerRefusal(actor: Actor, no: boolean, shown: Asked | undefined, s: State): string | null {
  if (actor !== 'supervisor' || no) return null;
  if (!s.pendingPermission) return s.state === 'awaiting-permission' ? NO_WORDS : 'It asks for nothing now';
  return blindRefusal(actor, no, shown, s);
}

/** Why words of hers, whoever sends them (a suggestion the owner accepts, a retry of a task she filed), are not sent on, or null. */
export const promptOfHersRefusal = (s: State, text: string): string | null => supervisorWordsRefusal(text) ?? supervisorPromptRefusal(showing(s), s.pendingPermission);

/**
 * Whether its folder is known to be trusted on its account: it shows what only comes after that question. Not of one that has exited, as it can have
 * exited at that very question; a node that guards trust knows better, and decides by what it saw.
 */
const pastTrust = (s: State): boolean => showing(s) === 'box' || s.state === 'awaiting-permission';

/** Why she hands it off to no other account, or null: a node of an older release says yes to its folder there, whatever was answered here. */
export const handoffRefusal = (actor: Actor, s: State, node: Guards): string | null =>
  (actor !== 'supervisor' || node?.guardsTrust || pastTrust(s) ? null : `It is not known to be past the question whether to trust its folder. ${OLDER}`);

/** What a session does that asks a question of Claude's own (`asksToChoose`), wherever the commander reads why it waits: no permission. */
export const CHOOSING = 'asks to choose among answers of its own';
