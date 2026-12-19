// The fleet page's task panel (RFC 002 A-4): tasks still running, what each must produce, and how Fleet checks it. A
// task that waits for the owner is not here: it is a decision card at the head of the page (UX rule 2).
import type { TaskInfo } from '@fleet/protocol';
import { Icon, navigate, relTime, shortPath, taskReasonText, taskStatusText } from '../kit/index.ts';

export function TasksPanel({ tasks }: { tasks: TaskInfo[] }) {
  if (!tasks.length) return null;
  return (
    <section className="card panel" data-testid="tasks-panel">
      <div className="section-head"><h2><Icon name="check" /> Tasks <span className="count">{tasks.length}</span></h2></div>
      {tasks.map((t) => <TaskRow key={t.id} t={t} />)}
    </section>
  );
}

function TaskRow({ t }: { t: TaskInfo }) {
  const check = t.done.kind === 'file' ? `${t.done.path}${t.done.contains ? ` holds «${t.done.contains}»` : ''}` : 'you confirm';
  return (
    <div className="task-row" data-testid="task-row" data-status={t.status}>
      <div className="task-head">
        <b title={t.objective}>{t.objective.length > 80 ? `${t.objective.slice(0, 79)}…` : t.objective}</b>
        <span className="badge">{taskStatusText(t.status)}</span>
      </div>
      <p className="muted small">
        {shortPath(t.cwd)} · done when {check} · try {t.attempts}/{t.maxAttempts} · due {relTime(t.deadlineAt)}
        {t.reason ? ` · ${taskReasonText(t.reason)}` : ''}
      </p>
      {t.sessionId && (
        <div className="task-actions">
          <button className="btn btn-small" onClick={() => navigate(`/session/${encodeURIComponent(t.sessionId!)}`)}><Icon name="terminal" size={14} /> Worker</button>
        </div>
      )}
    </div>
  );
}
