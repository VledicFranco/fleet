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
  'audit.forget': 'Removed a session',
  'audit.prompt': 'Sent a prompt',
  'audit.keys': 'Sent keys',
  'audit.interrupt': 'Interrupted',
  'audit.answer': 'Answered a permission request',
  'audit.trust': 'Trusted the folder',
  'audit.grant': 'Changed supervisor access',
  'audit.handoff': 'Handed off to another account',
  'audit.auto-rotate': 'Changed auto-rotate',
  'audit.suggest': 'Suggested a prompt',
  'audit.suggestion.accept': 'Accepted a suggestion',
  'audit.suggestion.dismiss': 'Dismissed a suggestion',
  'audit.supervisor.start': 'Started the supervisor',
  'audit.lysica.start': 'Woke Lysica',
  'audit.lysica.drive': 'Changed whether Lysica drives every worker',
  'audit.lysica.image': 'Painted a picture',
  'audit.lysica.edit': 'Retouched a picture',
  'audit.lysica.look': 'Looked at a picture',
  'audit.lysica.ask': 'Searched the web',
  'audit.lysica.upload': 'Showed Lysica a picture',
  'audit.account.create': 'Added an account',
  'audit.account.login': 'Opened an account login',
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
  'audit.release': 'Asked for a release',
  'audit.release.supervisor': 'Changed whether Lysica may release',
  'release.preparing': 'Building a release',
  'release.starting': 'Starting the new hub beside the running one',
  'release.switched': 'Switched to the new hub; watching it',
  'release.committed': 'New hub release is in place',
  'release.failed': 'Release did not go out',
  'release.rolled-back': 'New hub rolled back',
  'release.rollout.started': 'Updating the computers',
  'release.rollout.done': 'Every computer runs the new release',
  'release.rollout.failed': 'A computer could not update',
  'node.update.preparing': 'Computer is getting the new release',
  'node.update.draining': 'Computer waits for its sessions to finish their turns',
  'node.update.restarting': 'Computer restarts into the new release',
  'node.update.done': 'Computer runs the new release',
  'node.update.failed': 'Computer stayed on its release',
};
const EVENT_TONE: Record<string, 'ok' | 'warn' | 'err'> = {
  'account.depleted': 'warn', 'rotation.complete': 'ok', 'rotation.failed': 'err', 'rotation.unavailable': 'warn',
  'node.disconnected': 'warn', 'node.connected': 'ok', 'account.recovered': 'ok', 'hook.StopFailure': 'err', 'hook.PermissionRequest': 'warn',
  'release.committed': 'ok', 'release.failed': 'err', 'release.rolled-back': 'err', 'release.rollout.done': 'ok', 'release.rollout.failed': 'err',
  'node.update.done': 'ok', 'node.update.failed': 'err',
};

export function eventText(e: FleetEvent): string {
  if (e.kind === 'session.state') return `State: ${String(e.data.from ?? '?')} → ${String(e.data.to ?? '?')}`;
  if (e.kind === 'node.disconnected' && e.data.update === true) return 'Computer is restarting';
  return EVENT_TEXT[e.kind] ?? e.kind;
}
export function eventTone(e: FleetEvent): 'ok' | 'warn' | 'err' | 'plain' {
  if (e.kind === 'node.disconnected' && e.data.update === true) return 'plain'; // its update, not an alarm (ADR-006)
  return EVENT_TONE[e.kind] ?? 'plain';
}
/** The one detail worth showing next to an event, if any. */
export function eventDetail(e: FleetEvent): string {
  const d = e.data;
  const pick = d.text ?? d.prompt ?? d.lastMessage ?? d.message ?? d.reason ?? d.error ?? d.refused ?? d.tool ?? d.name ?? d.grant ?? d.cwd
    ?? (typeof d.release === 'string' ? d.release.slice(0, 12) : undefined) ?? d.ref;
  if (pick === undefined || pick === null || pick === '') return '';
  const s = typeof pick === 'string' ? (pick.startsWith('/') ? shortPath(pick) : pick) : JSON.stringify(pick);
  return s.length > 90 ? `${s.slice(0, 87)}…` : s;
}
