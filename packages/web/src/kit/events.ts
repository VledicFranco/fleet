// Fleet events in the owner's words: a sentence per event kind, a tone (ok, warn, err) and the one detail worth
// showing, and the toast the page says when one comes. Pure but for her name, which a toast says of her session
// (`sessionName`); EventList (widgets.tsx) draws them, App says the toasts.
import type { AccountInfo, FleetEvent, NodeInfo, Report, Reported, RuleWhy, SessionInfo } from '@fleet/protocol';
import { picturesText, reportOf, withoutPictures } from '@fleet/protocol/browser';
import { sessionName } from '../data/index.ts';
import { shortPath } from './format.ts';
import { PLAN_ENDED, planRefused } from './plan.ts';
import { copyLine } from './worktree.ts';

const EVENT_TEXT: Record<string, string> = {
  'node.connected': 'Computer came online',
  'node.disconnected': 'Computer went offline',
  'account.created': 'Account added',
  'account.depleted': 'Account ran out of usage',
  'account.recovered': 'Account has headroom again',
  'account.refresh.failed': 'Could not check an account\'s login',
  'session.started': 'Session started',
  'session.start.failed': 'A session did not start',
  'session.orphan.reaped': 'Ended what was still running from before Fleet stopped on its computer',
  'session.resumed': 'Came back after Fleet restarted on its computer',
  // Work a restart cut (ADR-035): what became of it.
  'cut.resumed': 'Goes on by itself with the work the restart cut',
  'cut.asked': 'Asks you whether to go on with the work a restart cut',
  'cut.left': 'Does not go on by itself with the work a restart cut',
  'session.exited': 'Session ended',
  'session.handoff': 'Moved to another account',
  'session.login.changed': 'Started again under another login than before',
  'session.trust.auto': 'Folder trusted',
  'session.initial-prompt': 'First prompt sent',
  'session.initial-prompt.skipped': 'First prompt was not sent',
  'session.submit.retry': 'Prompt confirmed again',
  'session.submit.undelivered': 'A prompt was typed but not sent',
  'session.screen.unknown': 'It shows no prompt box that Fleet knows, or one in shell mode: what Lysica sends is held back until its prompt box is seen, and words of hers in shell mode stay there, unsent, until they are cleared',
  'rotation.complete': 'Switched accounts and continued',
  'rotation.failed': 'Could not switch accounts',
  'rotation.unavailable': 'No other account has headroom',
  'audit.spawn': 'Started a session',
  'audit.kill': 'Stopped a session',
  'memory.read': 'Lysica read the kept facts',
  'audit.memory.remember': 'Kept a fact',
  'audit.memory.forget': 'Forgot a fact',
  'audit.memory.general': 'Made a fact true in every domain',
  // The rule on what she does after reading outside text (ADR-007) is only counted by yet: it holds nothing back.
  'audit.gate.shadow': 'Went ahead; a rule that is only being tried would have asked you, for Lysica had read outside text',
  // Once a conversation (hub api/common.ts countUnfilteredRead), so it says what ends it: her computer takes the release by itself,
  // last in a rollout; only one that runs from a checkout (`data.checkout`) waits for the owner (eventText).
  'fleet.read.unfiltered': 'Lysica\'s tools are from an older Fleet until her computer takes this release, so this conversation of hers counts as having read outside text',
  'audit.task': 'Filed a task',
  'audit.task.cancel': 'Canceled a task',
  'audit.task.confirm': 'Answered a task',
  'task.created': 'Task filed',
  'task.started': 'Task handed to a worker',
  'task.verifying': 'Checking the task',
  'task.suspended': 'Task waits for you',
  'task.retried': 'Task sent back: check failed',
  'task.requeued': 'Task given to a new worker',
  'task.solved': 'Task solved (checked)',
  'task.residual': 'Task ended unsolved',
  'task.canceled': 'Task canceled',
  'task.told': 'Told Lysica that her tasks ended',
  'task.telling.failed': 'Could not tell Lysica that her tasks ended',
  'audit.workstream.open': 'Opened a workstream',
  'audit.workstream.update': 'Changed a workstream',
  'audit.workstream.entry': 'Added to a workstream\'s timeline',
  'audit.workstream.close': 'Closed a workstream',
  'audit.workstream.reopen': 'Took up a workstream again',
  // Decision cards (H-9): who asked hears how a card ended as a note of Fleet's.
  'audit.card.create': 'A decision card asks you',
  'audit.card.answer': 'Answered a decision card',
  'audit.card.withdraw': 'A decision card was taken back',
  'card.expired': 'A decision card ended unanswered',
  'audit.card.told': 'Whoever asked a decision card heard how it ended',
  'card.untold': 'Whoever asked a decision card has not heard how it ended yet',
  'audit.card.lost': 'Whoever asked a decision card never heard how it ended',
  // Standing rules (H-10): what the owner made a rule of an answer, and what was done or asked because of one.
  'audit.rule.grant': 'You made a rule: it is done without asking you',
  'audit.rule.decline': 'You did not make it a rule',
  'audit.rule.act': 'Ended an idle worker under a rule of yours',
  'audit.rule.take-back': 'A rule of yours was taken back: you are asked again',
  'rule.used': 'Ended a worker under a rule of yours',
  'rule.refused': 'You are asked: a rule of yours did not cover it',
  'rule.failed': 'What a rule of yours allowed did not go through',
  'audit.start-again': 'Started an ended worker again',
  // What happened outside Fleet (ADR-020): both name the event by its number, never a word of it.
  'event.kept': 'Something from outside waits for Lysica',
  'audit.event.triage': 'Decided about something from outside',
  'audit.forget': 'Removed a session',
  // A session's own git worktree (N-7, ADR-025): what became of it once its session was removed.
  'session.worktree': 'A session\'s separate copy stays',
  'audit.prompt': 'Sent a prompt',
  'audit.picture': 'Sent an image to a session\'s computer',
  'audit.keys': 'Sent keys',
  'audit.interrupt': 'Interrupted',
  'audit.answer': 'Answered a permission request',
  'audit.answer.refused': 'An answer was refused: nothing was typed',
  'audit.trust': 'Trusted the folder',
  'audit.grant': 'Changed what Lysica may do',
  'audit.handoff': 'Handed off to another account',
  'audit.auto-rotate': 'Changed auto-rotate',
  'audit.suggest': 'Suggested a prompt',
  'audit.suggestion.accept': 'Accepted a suggestion',
  'audit.suggestion.dismiss': 'Dismissed a suggestion',
  'audit.suggestion.unknown': 'A sent suggestion may have arrived: check the session before sending it again',
  'audit.suggestion.undelivered': 'A suggestion could not be sent; it waits again',
  'audit.suggestion.withdrawn': 'A suggestion could not be sent; its task had ended',
  'audit.suggestion.delivered': 'A suggestion reached its session',
  'audit.lysica.start': 'Woke Lysica',
  'audit.lysica.revive': 'Woke Lysica again',
  'audit.lysica.retire': 'Retired an earlier Lysica session',
  'audit.lysica.rest': 'Stopped Lysica for her sleep',
  'audit.lysica.refresh': 'Restarted Lysica between turns to give her the current charter',
  'audit.lysica.trust': 'Let Lysica into her base camp',
  'audit.lysica.wake': 'Asked Lysica to wake',
  'audit.lysica.sleep': 'Put Lysica to sleep',
  'lysica.stop.failed': 'Could not stop a Lysica session',
  'lysica.waiting': 'Lysica is waiting to wake',
  'lysica.wake.failed': 'Lysica could not wake',
  'lysica.news.failed': 'Could not tell Lysica about a release',
  'lysica.events.failed': 'Could not tell Lysica that something from outside waits',
  'lysica.idle.told': 'Told Lysica which workers stand still',
  'lysica.idle.failed': 'Could not tell Lysica that workers stand still',
  'idle.asked': 'Asks you what should become of a worker that stands still',
  'idle.not-ended': 'Did not end a worker you chose to end',
  'audit.idle.leave': 'Left a worker that stands still as it is',
  'audit.idle.switch': 'Changed whether Lysica is told of workers that stand still',
  'audit.preference.keep': 'Wrote how you want workers managed',
  'audit.preference.link': 'Changed which of yours a proposal on how workers are managed would replace',
  'audit.preference.confirm': 'Confirmed how you want workers managed',
  'audit.preference.decline': 'Turned down a proposal on how workers are managed',
  'audit.preference.take-back': 'Took back how you want workers managed',
  'audit.lysica.persona': 'Changed who the commander is',
  'lysica.persona.failed': 'Could not use Lysica\'s persona file',
  'session.revived': 'Session started again',
  'session.domain': 'Session joined a domain',
  'audit.domain': 'Had your domains file decide a session\'s domain again',
  'audit.lysica.drive': 'Changed whether Lysica drives every worker',
  'audit.lysica.image': 'Painted a picture',
  'audit.lysica.edit': 'Retouched a picture',
  'audit.lysica.look': 'Looked at a picture',
  'audit.lysica.ask': 'Searched the web',
  'audit.lysica.upload': 'Showed Lysica a picture',
  'audit.account.create': 'Added an account',
  'audit.account.login': 'Opened an account login',
  'account.login.complete': 'Account logged in',
  'account.login.changed': 'Account is logged in under another address now',
  'account.login.incomplete': 'An account is still not logged in',
  'account.login.error': 'Could not tell whether an account is logged in',
  'audit.account.probe': 'Checked account usage',
  'audit.account.remove': 'Removed an account',
  // The vault (ADR-010): audits carry the secret's name, never its value.
  'audit.vault.put': 'Saved a secret',
  'audit.vault.delete': 'Deleted a secret',
  'audit.vault.reveal': 'Revealed a secret',
  'audit.vault.read': 'Read a secret for an agent',
  'audit.vault.use': 'A session read a secret',
  'audit.vault.grant': 'Gave a session secrets',
  'audit.vault.profile': 'Changed whether Lysica may use a browser',
  'audit.browser.hold': 'Took a session\'s browser over, or handed it back',
  'audit.browser.look': 'Read the page in a session\'s browser',
  // The owner's accounts in a browser (E-5): by id, never by name.
  'audit.connection.add': 'Added an account in a browser',
  'audit.connection.update': 'Changed an account in a browser',
  'audit.connection.remove': 'Removed an account in a browser',
  // Plugins (ADR-017): an audit names the plugin and its connection, never what was read.
  'audit.plugin.connect': 'Connected an account',
  'audit.plugin.update': 'Changed a connection',
  'audit.plugin.remove': 'Removed a connection',
  'audit.plugin.again': 'Asked a connection to read again',
  'audit.plugin.login': 'Opened a provider\'s login',
  'audit.plugin.logged-in': 'Logged in at a provider',
  'audit.plugin.act': 'Pressed a button on a card',
  'audit.plugin.undo': 'Took back a press on a card',
  'audit.plugin.tool': 'Used a plugin\'s tool',
  'audit.plugin.read': 'Had a model sum up messages',
  'hook.SessionStart': 'Claude Code is ready',
  'hook.UserPromptSubmit': 'Prompt received',
  'hook.PreToolUse': 'Tool starting',
  'hook.PostToolUse': 'Tool finished',
  'hook.PostToolUseFailure': 'Tool failed',
  'hook.PermissionRequest': 'Claude asked for permission',
  'hook.lost': 'A permission request did not reach Fleet: until the prompt box is back, new questions are answered in the terminal',
  'hook.Stop': 'Claude finished its turn',
  'hook.StopFailure': 'Turn stopped with an error',
  'hook.Notification': 'Notification',
  'hook.MessageDisplay': 'Said something between two steps',
  'hook.SessionEnd': 'Claude Code closed',
  'audit.release': 'Asked for a release',
  'audit.release.supervisor': 'Changed whether Lysica may release',
  'release.preparing': 'Building a release',
  'release.starting': 'Starting the new hub beside the running one',
  'release.switched': 'Switched to the new hub; watching it',
  'release.committed': 'New hub release is in place',
  'release.failed': 'Release did not go out',
  'release.rolled-back': 'New hub rolled back',
  'release.rollout.started': 'Updating the computers',
  'release.rollout.done': 'Updating the computers is done',
  'release.rollout.failed': 'A computer could not update',
  'node.update.preparing': 'Computer is getting the new release',
  'node.update.draining': 'Computer waits for its sessions to finish their turns',
  'node.update.restarting': 'Computer restarts into the new release',
  'node.update.done': 'Computer runs the new release',
  'node.update.failed': 'Computer stayed on its release',
};
const EVENT_TONE: Record<string, 'ok' | 'warn' | 'err'> = {
  'session.submit.undelivered': 'warn', 'session.screen.unknown': 'warn', 'cut.resumed': 'ok', 'cut.asked': 'warn', 'idle.asked': 'warn', 'idle.not-ended': 'warn', 'lysica.idle.failed': 'warn', 'audit.answer.refused': 'warn',
  'account.depleted': 'warn', 'account.login.changed': 'warn', 'session.login.changed': 'warn', 'rotation.complete': 'ok', 'rotation.failed': 'err', 'rotation.unavailable': 'warn',
  'node.disconnected': 'warn', 'node.connected': 'ok', 'account.recovered': 'ok', 'hook.StopFailure': 'err', 'hook.PermissionRequest': 'warn',
  'audit.suggestion.unknown': 'warn', 'audit.suggestion.undelivered': 'warn', 'audit.suggestion.withdrawn': 'warn', 'audit.suggestion.delivered': 'ok',
  'audit.card.create': 'warn', 'audit.card.answer': 'ok', 'audit.card.withdraw': 'warn', 'card.expired': 'warn', 'audit.card.told': 'ok', 'card.untold': 'warn', 'audit.card.lost': 'err',
  'audit.rule.grant': 'ok', 'audit.rule.act': 'ok', 'rule.failed': 'warn', 'rule.used': 'ok',
  'release.committed': 'ok', 'release.failed': 'err', 'release.rolled-back': 'err', 'release.rollout.done': 'ok', 'release.rollout.failed': 'err',
  'observe.errors': 'warn',
  'node.update.done': 'ok', 'node.update.failed': 'err',
  'session.start.failed': 'err', 'account.refresh.failed': 'warn', 'account.login.incomplete': 'warn', 'account.login.error': 'warn',
};

/** The toast's second line when rotation could not move a session: the cap when the hub says it blocked it
 *  (`data.cap`), else usage. */
export function rotationToastDetail(e: FleetEvent): string {
  return typeof e.data?.cap === 'number'
    ? 'Every other account with headroom is at its session cap; it switches when a place frees up.'
    : 'No other account on that computer has headroom.';
}

/** What a restart of its computer cut of a session's work (`data.cut`), or undefined: nothing, or a kind this page does not know. */
const CUT: Record<string, string> = { turn: 'Its computer restarted in the middle of its turn', question: 'Its computer restarted while a question of its waited for an answer' };
const cutText = (e: FleetEvent): string | undefined => (typeof e.data.cut === 'string' && Object.hasOwn(CUT, e.data.cut) ? CUT[e.data.cut] : undefined);
/** Work that stays cut and that nothing else tells the owner of: no card asks, and nobody decided it. */
const staysCut = (e: FleetEvent): boolean => e.kind === 'cut.left' && (e.data.fresh === true || e.data.unasked === true);

/** Sessions of one computer that go on within so long of each other are said in one toast. */
const TOGETHER_MS = 60_000;
/** How many sessions of the computer this one is on went on by themselves by now, since a moment before. */
const wentOn = (e: FleetEvent, events: readonly FleetEvent[]): number => new Set(events
  .filter((x) => x.kind === e.kind && x.nodeId === e.nodeId && x.id <= e.id && Date.parse(e.at) - Date.parse(x.at) < TOGETHER_MS).map((x) => x.sessionId)).size;

/** What the page says in a toast when an event comes: a session that switched accounts or ran out of usage, one whose work a restart
 *  cut (that it goes on, or stays so; where it asks, its card in the tray says it), an account out of usage, a computer gone (not for an update); nothing for any other. Her
 *  session by the name she goes by. A toast with a `key` takes the place of the one before it. */
export function momentToast(e: FleetEvent, sessions: readonly SessionInfo[], accounts: readonly AccountInfo[], page: { nodes: readonly NodeInfo[]; events: readonly FleetEvent[] } = { nodes: [], events: [] }): { tone: 'ok' | 'warn'; title: string; body?: string; key?: string } | null {
  const session = () => { const s = sessions.find((x) => x.id === e.sessionId); return s ? sessionName(s) : 'A session'; };
  const account = (id: unknown) => accounts.find((a) => a.id === id)?.name ?? 'An account';
  if (e.kind === 'rotation.complete') return { tone: 'ok', title: `${session()} switched accounts${e.data.resumed === false ? '' : ' and kept going'}`, body: typeof e.data.to === 'string' ? `Now on ${account(e.data.to)}` : undefined };
  if (e.kind === 'rotation.unavailable' || e.kind === 'rotation.failed') return { tone: 'warn', title: `${session()} ${planRefused(sessions.find((x) => x.id === e.sessionId)?.limitHit?.message) ? `stopped: ${PLAN_ENDED}` : 'is out of usage'}`, body: rotationToastDetail(e) };
  const cut = cutText(e) ?? 'Its computer restarted', why = String(e.data.why ?? '');
  if (e.kind === 'cut.resumed') {
    const many = wentOn(e, page.events), computer = page.nodes.find((n) => n.id === e.nodeId)?.name ?? 'a computer', key = e.nodeId ? { key: `cut.resumed ${e.nodeId}` } : {};
    if (many > 1) return { tone: 'ok', title: `${many} sessions on ${computer} go on by themselves`, body: 'Its restart had cut their work.', ...key };
    return { tone: 'ok', title: `${session()} goes on by itself`, body: `${cut}.${e.data.cut === 'question' ? ' It asks again if it still needs one.' : ''}`, ...key };
  }
  if (staysCut(e)) return { tone: 'warn', title: `${session()} does not go on by itself`, body: `${cut}: ${why}` };
  if (e.kind === 'account.depleted') return { tone: 'warn', title: refused(e) ? `${account(e.accountId)} cannot be used: ${PLAN_ENDED}` : `${account(e.accountId)} ran out of usage` };
  if (e.kind === 'node.disconnected' && e.data.update !== true) return { tone: 'warn', title: `${String(e.data.name ?? 'A computer')} went offline` };
  return null;
}

/** What the owner did to who commands (V-10): the record names the persona. */
const PERSONA_ACT: Record<string, string> = { choose: 'Chose who commands', save: 'Saved a commander persona', remove: 'Removed a commander persona' };

/** Why a rule of the owner's did not cover an act (H-10). */
const UNCOVERED: Record<RuleWhy, string> = {
  'no-limit': 'the rule has no limit', changed: 'the rule would read otherwise now', 'used-up': 'as many as it, or all your rules together, allow in 24 hours were done',
  'not-idle': 'the worker was not idle for long enough', 'in-use': 'something was on its way to the worker, or may wait in its prompt box, it was being moved, or you were writing', task: 'the worker had a task',
  asked: 'a card about the worker or a prompt for it waits, you said no to one, or work of its that a restart cut was left there', running: 'what the worker started may still be at work',
  'not-allowed': 'that worker is not hers to end: «drives every worker» is off',
};

/** What was decided about an event (ADR-020). */
const DECIDED: Record<string, string> = { ignored: 'ignored', noted: 'noted', attached: 'added to a workstream', started: 'work started', carded: 'you are asked' };
/** A workstream that came back to her: Fleet's own (hub reminders/), though it comes by the same door. */
const cameBack = (e: FleetEvent): boolean => String(e.data.source).startsWith('workstream.');
/** The owner's own schedule by its id in their file (hub time-place/), when that is where an event came from. */
const scheduleOf = (e: FleetEvent): string | undefined => /^clock\.(.+)$/.exec(String(e.data.source))?.[1];

/** An account's plan was refused: the event is that of one that ran out, and its reason is the refusal's words. */
const refused = (e: FleetEvent): boolean => e.kind === 'account.depleted' && typeof e.data.reason === 'string' && planRefused(e.data.reason);

export function eventText(e: FleetEvent): string {
  if (refused(e)) return 'Account cannot be used: its plan ended or is unpaid';
  if (e.kind === 'rule.failed' && e.data.unsure) return 'What a rule of yours allowed may not have gone through';
  if (e.kind === 'rule.used' && e.data.failed) return e.data.unsure ? 'May not have ended a worker under a rule of yours' : 'Could not end a worker under a rule of yours';
  if (e.kind === 'event.kept' && scheduleOf(e)) return 'A schedule of yours came due and waits for Lysica';
  if (e.kind === 'event.kept' && cameBack(e)) return 'A matter of yours came back to Lysica';
  if (e.kind === 'audit.event.triage') {
    const outcome = String(e.data.outcome);
    return `${scheduleOf(e) ? 'Decided about a schedule of yours' : cameBack(e) ? 'Decided about a matter of yours that came back' : EVENT_TEXT[e.kind]}${Object.hasOwn(DECIDED, outcome) ? `: ${DECIDED[outcome]}` : ''}`;
  }
  if (e.kind === 'audit.workstream.open' && e.data.todo) return 'Kept a to-do';
  if (e.kind === 'session.resumed') return cutText(e) ?? EVENT_TEXT[e.kind];
  if (e.kind === 'rotation.complete' && e.data.resumed === false) return 'Switched accounts'; // and waits there: for the owner, say, after a restart cut its work twice
  if (e.kind === 'session.state') return `State: ${String(e.data.from ?? '?')} → ${String(e.data.to ?? '?')}`;
  if (e.kind === 'audit.suggestion.unknown' && e.data.withdrawn) return `${EVENT_TEXT[e.kind]}; its task had ended`;
  if (e.kind === 'audit.suggestion.delivered') {
    const base = e.data.accepted === false && !e.data.queued ? 'A suggestion was typed, but Claude has not confirmed it: check the session before sending it again' : 'A suggestion reached its session';
    return e.data.withdrawn ? `${base}; its task had ended` : base;
  }
  if (e.kind === 'session.initial-prompt' && e.data.accepted === false) return 'First prompt was typed, but nothing says that Claude has it';
  if (e.kind === 'node.disconnected' && e.data.update === true) return 'Computer is restarting';
  if (e.kind === 'audit.kill' && e.data.failed) return 'A stop did not go through';
  if (e.kind === 'audit.memory.general' && e.data.general === false) return 'Made a fact true in its own domain only';
  // A start in its own worktree that git refused for someone else: its detail is git's own line, which only the owner's page shows (N-7).
  if (e.kind === 'audit.spawn' && e.data.failed) return 'A start did not go through';
  if (e.kind === 'audit.lysica.persona' && typeof e.data.act === 'string' && Object.hasOwn(PERSONA_ACT, e.data.act)) return PERSONA_ACT[e.data.act];
  if (e.kind === 'audit.forget' && e.data.failed) return 'A removal did not go through';
  if (e.kind === 'audit.start-again' && e.data.failed) return 'A start did not go through';
  if (e.kind === 'session.worktree') return e.data.fate === 'removed' ? 'A session\'s separate copy went with it' : e.data.fate === 'partly' ? 'Part of a session\'s separate copy stays' : EVENT_TEXT[e.kind];
  const report = reported(e);
  if (report) return reportedText(report);
  if (e.kind === 'audit.prompt' && e.data.refused) return 'A prompt was refused: nothing was typed';
  if (e.kind === 'audit.prompt' && e.data.login) return 'Sent the login its code';
  if (e.kind === 'fleet.read.unfiltered' && e.data.checkout === true) return 'Lysica\'s tools are from an older Fleet, so this conversation of hers counts as having read outside text: update her computer, which runs Fleet from a checkout';
  // What failed often (O-4), by a feature of Fleet's or a kind of event, in that event's own sentence. No number: more may have failed since.
  if (e.kind === 'observe.errors') return e.data.failure ? `Ten or more times in one day: ${EVENT_TEXT[String(e.data.failure)] ?? String(e.data.failure)}` : `Ten or more calls failed in one day: ${String(e.data.feature)}`;
  if (e.kind === 'plugin.health') return e.data.health === 'ok' ? 'A connection reads again' : e.data.health === 'auth' ? 'A connection needs a login' : 'A connection does not read';
  return EVENT_TEXT[e.kind] ?? e.kind;
}
const REPORTED: Record<Reported, string> = { agent: 'A background agent reported back', task: 'A background agent or task reported back', session: 'Another session sent a message' };
/** What a turn began with that nobody prompted, and who sent it, where that is said. */
export const reportedText = ({ from, by }: Pick<Report, 'from' | 'by'>): string => `${REPORTED[from]}${by === null ? '' : ` · from ${by}`}`;
const reported = (e: FleetEvent): Report | null => (e.kind === 'hook.UserPromptSubmit' ? reportOf(e.data) : null);

export function eventTone(e: FleetEvent): 'ok' | 'warn' | 'err' | 'plain' {
  if (e.kind === 'audit.suggestion.delivered' && ((e.data.accepted === false && !e.data.queued) || e.data.withdrawn)) return 'warn';
  if (e.kind === 'session.initial-prompt' && e.data.accepted === false) return 'warn';
  if (e.kind === 'audit.kill' && e.data.failed) return 'warn';
  if ((e.kind === 'audit.spawn' || e.kind === 'rule.used') && e.data.failed) return 'warn';
  if (e.kind === 'audit.forget' && e.data.failed) return 'warn';
  if (e.kind === 'audit.start-again' && e.data.failed) return 'warn';
  if (e.kind === 'session.worktree') return e.data.fate === 'removed' ? 'ok' : 'warn';
  if (staysCut(e) || (e.kind === 'session.resumed' && cutText(e))) return 'warn';
  if (e.kind === 'audit.prompt' && e.data.refused) return 'warn';
  if (e.kind === 'node.disconnected' && e.data.update === true) return 'plain'; // its update, not an alarm (ADR-006)
  if (e.kind === 'plugin.health') return e.data.health === 'ok' ? 'ok' : e.data.health === 'auth' ? 'warn' : 'err';
  return EVENT_TONE[e.kind] ?? 'plain';
}
/** The one detail worth showing next to an event, if any, short; whole for a removed session's copy, which nothing else says. */
export function eventDetail(e: FleetEvent): string {
  const copy = copyLine(e);
  if (copy) return copy.command ? `${copy.says} ${copy.command}` : copy.says;
  const d = e.data;
  if (e.kind === 'audit.event.triage') return [scheduleOf(e) ?? d.source, d.ref].filter(Boolean).join(', ');
  if (e.kind === 'account.login.changed') return `${d.from} → ${d.email}`;
  if (e.kind === 'session.login.changed') return `the login of the account ${d.account}`;
  if (e.kind === 'session.resumed') return ''; // its reason is a code, which the sentence says in words
  if (e.kind === 'audit.rule.grant') return String(d.words); // whole: it is what was granted
  if (e.kind === 'audit.rule.act') return `${String(d.used)} of ${String(d.perDay)} in 24 hours`;
  if (e.kind === 'rule.refused') return Object.hasOwn(UNCOVERED, String(d.why)) ? UNCOVERED[d.why as RuleWhy] : '';
  // How many images went with it: their sizes are on record, and nothing else of them (ADR-044). One put in by hand in the terminal is known by Claude Code's line for it.
  const sent = e.kind === 'audit.prompt' && Array.isArray(d.pictures) ? { pictures: d.pictures.length, words: String(d.text ?? '') }
    : e.kind === 'hook.UserPromptSubmit' && typeof d.prompt === 'string' && !reported(e) ? withoutPictures(d.prompt) : null;
  if (sent?.pictures) return [picturesText(sent.pictures), sent.words.slice(0, 80)].filter(Boolean).join(' · ');
  const pick = (e.kind.startsWith('cut.') || e.kind === 'audit.card.withdraw' ? d.why : undefined) ?? d.text ?? (reported(e)?.text ?? d.prompt) ?? d.lastMessage ?? d.message ?? d.reason ?? d.error ?? d.refused ?? d.tool ?? d.name ?? d.grant ?? d.cwd ?? d.domain
    ?? (typeof d.release === 'string' ? d.release.slice(0, 12) : undefined) ?? d.ref ?? d.plugin ?? d.failed;
  if (pick === undefined || pick === null || pick === '') return '';
  const s = typeof pick === 'string' ? (pick.startsWith('/') ? shortPath(pick) : pick) : JSON.stringify(pick);
  return s.length > 90 ? `${s.slice(0, 87)}…` : s;
}
