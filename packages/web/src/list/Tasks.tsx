// The list's tasks: what each must produce, how Fleet checks it, and how far it is. One that waits for the
// owner is answered in the tray of what needs them (UX.md rule 2); here it is only named.
import type { TaskInfo } from '@fleet/protocol';
import { named } from '../data/index.ts';
import { Icon, navigate, relTime, sessionPath, shortPath, taskReasonText, taskStatusText, taskTone, ToneBadge } from '../kit/index.ts';

export function TasksPanel({ tasks, online }: { tasks: TaskInfo[]; online: ReadonlySet<string> }) {
  if (!tasks.length) return null;
  return (
    <section data-testid="tasks-panel">
      <h2><Icon name="check" /> Tasks <span className="count">{tasks.length}</span></h2>
      {tasks.map((t) => <TaskRow key={t.id} t={t} online={online.has(t.nodeId)} />)}
    </section>
  );
}

function TaskRow({ t, online }: { t: TaskInfo; online: boolean }) {
  const check = t.done.kind === 'file' ? `${t.done.path}${t.done.contains ? ` holds «${t.done.contains}»` : ''}` : 'you confirm';
  return (
    <div className="task-row" data-testid="task-row" data-status={t.status}>
      <div className="task-head">
        <b title={t.objective}>{t.objective.length > 80 ? `${t.objective.slice(0, 79)}…` : t.objective}</b>
        <ToneBadge tone={taskTone(t, online)}>{taskStatusText(t.status)}</ToneBadge>
      </div>
      <p className="muted small">
        {shortPath(t.cwd)} · done when {check} · try {t.attempts}/{t.maxAttempts} · due {relTime(t.deadlineAt)}
        {t.reason ? ` · ${named(taskReasonText(t.reason))}` : ''}
      </p>
      {t.sessionId && (
        <div className="task-actions">
          <button className="btn btn-small" onClick={() => navigate(sessionPath(t.sessionId!))}><Icon name="terminal" size={14} /> Worker</button>
        </div>
      )}
    </div>
  );
}
