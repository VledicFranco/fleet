// Fleet events in the owner's words: a sentence per event kind, a tone (ok, warn, err) and the one detail worth
// showing. Pure; EventList (widgets.tsx) draws them.
import type { FleetEvent } from '@fleet/protocol';
import { shortPath } from './format.ts';

const EVENT_TEXT: Record<string, string> = {
  'node.connected': 'Computer came online',
  'node.disconnected': 'Computer went offline',
  'account.created': 'Account added',
  'account.depleted': 'Account ran out of usage',
  'account.recovered': 'Account has headroom again',
  'session.started': 'Session started',
  'session.resumed': 'Session resumed',
  'session.exited': 'Session ended',
  'session.handoff': 'Moved to another account',
  'session.trust.auto': 'Folder trusted',
  'session.initial-prompt': 'First prompt sent',
  'session.initial-prompt.skipped': 'First prompt was not sent',
  'session.submit.retry': 'Prompt confirmed again',
  'rotation.complete': 'Switched accounts and continued',
  'rotation.failed': 'Could not switch accounts',
  'rotation.unavailable': 'No other account has headroom',
  'audit.spawn': 'Started a session',
  'audit.kill': 'Stopped a session',
  'memory.read': 'Lysica read the kept facts',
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
  'audit.forget': 'Removed a session',
  'audit.prompt': 'Sent a prompt',
  'audit.keys': 'Sent keys',
  'audit.interrupt': 'Interrupted',
  'audit.answer': 'Answered a permission request',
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
  'audit.lysica.trust': 'Let Lysica into her base camp',
  'audit.lysica.wake': 'Asked Lysica to wake',
  'audit.lysica.sleep': 'Put Lysica to sleep',
  'lysica.stop.failed': 'Could not stop a Lysica session',
  'lysica.waiting': 'Lysica is waiting to wake',
  'lysica.wake.failed': 'Lysica could not wake',
  'session.revived': 'Session started again',
  'audit.lysica.drive': 'Changed whether Lysica drives every worker',
  'audit.lysica.image': 'Painted a picture',
  'audit.lysica.edit': 'Retouched a picture',
  'audit.lysica.look': 'Looked at a picture',
  'audit.lysica.ask': 'Searched the web',
  'audit.lysica.upload': 'Showed Lysica a picture',
  'audit.account.create': 'Added an account',
  'audit.account.login': 'Opened an account login',
  'account.login.complete': 'Account logged in',
  'audit.account.probe': 'Checked account usage',
  'audit.account.remove': 'Removed an account',
  'hook.SessionStart': 'Claude Code is ready',
  'hook.UserPromptSubmit': 'Prompt received',
  'hook.PreToolUse': 'Tool starting',
  'hook.PostToolUse': 'Tool finished',
  'hook.PermissionRequest': 'Claude asked for permission',
  'hook.Stop': 'Claude finished its turn',
  'hook.StopFailure': 'Turn stopped with an error',
  'hook.Notification': 'Notification',
  'hook.SessionEnd': 'Claude Code closed',
};
const EVENT_TONE: Record<string, 'ok' | 'warn' | 'err'> = {
  'account.depleted': 'warn', 'rotation.complete': 'ok', 'rotation.failed': 'err', 'rotation.unavailable': 'warn',
  'node.disconnected': 'warn', 'node.connected': 'ok', 'account.recovered': 'ok', 'hook.StopFailure': 'err', 'hook.PermissionRequest': 'warn',
  'audit.suggestion.unknown': 'warn', 'audit.suggestion.undelivered': 'warn', 'audit.suggestion.withdrawn': 'warn', 'audit.suggestion.delivered': 'ok',
};

export function eventText(e: FleetEvent): string {
  if (e.kind === 'session.state') return `State: ${String(e.data.from ?? '?')} → ${String(e.data.to ?? '?')}`;
  if (e.kind === 'audit.suggestion.unknown' && e.data.withdrawn) return `${EVENT_TEXT[e.kind]}; its task had ended`;
  if (e.kind === 'audit.suggestion.delivered') {
    const base = e.data.accepted === false ? 'A suggestion was typed, but Claude has not confirmed it: check the session before sending it again' : 'A suggestion reached its session';
    return e.data.withdrawn ? `${base}; its task had ended` : base;
  }
  return EVENT_TEXT[e.kind] ?? e.kind;
}
export function eventTone(e: FleetEvent): 'ok' | 'warn' | 'err' | 'plain' {
  if (e.kind === 'audit.suggestion.delivered' && (e.data.accepted === false || e.data.withdrawn)) return 'warn';
  return EVENT_TONE[e.kind] ?? 'plain';
}
/** The one detail worth showing next to an event, if any. */
export function eventDetail(e: FleetEvent): string {
  const d = e.data;
  const pick = d.text ?? d.prompt ?? d.lastMessage ?? d.message ?? d.reason ?? d.tool ?? d.name ?? d.grant ?? d.cwd;
  if (pick === undefined || pick === null || pick === '') return '';
  const s = typeof pick === 'string' ? (pick.startsWith('/') ? shortPath(pick) : pick) : JSON.stringify(pick);
  return s.length > 90 ? `${s.slice(0, 87)}…` : s;
}
