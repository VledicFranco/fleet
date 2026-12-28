// The list's tasks: what each must produce, how Fleet checks it, and how far it is. One that waits for the
// owner is answered in the tray of what needs them (UX.md rule 2); here it is only named. One that ended stays until the owner has seen that (A-25).
import { useEffect, useRef } from 'react';
import type { TaskInfo } from '@fleet/protocol';
import { Icon, navigate, relTime, sessionPath, shortPath, taskEnded, taskReasonText, taskStatusText, taskTone, taskUnsolved, ToneBadge } from '../kit/index.ts';

/** `opened`: the list was opened for this one. */
export function TasksPanel({ tasks, online, opened }: { tasks: TaskInfo[]; online: ReadonlySet<string>; opened?: number }) {
  if (!tasks.length) return null;
  return (
    <section data-testid="tasks-panel">
      <h2><Icon name="check" /> Tasks <span className="count">{tasks.length}</span></h2>
      {tasks.map((t) => <TaskRow key={t.id} t={t} online={online.has(t.nodeId)} opened={t.id === opened} />)}
    </section>
  );
}

function TaskRow({ t, online, opened }: { t: TaskInfo; online: boolean; opened: boolean }) {
  const own = useRef<HTMLDivElement>(null);
  useEffect(() => { if (opened) own.current?.scrollIntoView({ block: 'center' }); }, [opened]);
  const check = t.done.kind === 'file' ? `${t.done.path}${t.done.contains ? ` holds «${t.done.contains}»` : ''}` : 'you confirm';
  return (
    <div ref={own} className="task-row" aria-current={opened || undefined} data-testid="task-row" data-status={t.status}>
      <div className="task-head">
        <b title={t.objective}>{t.objective.length > 80 ? `${t.objective.slice(0, 79)}…` : t.objective}</b>
        <ToneBadge tone={taskTone(t, online)} unsolved={taskUnsolved(t)}>{taskStatusText(t.status)}</ToneBadge>
      </div>
      <p className="muted small">
        {shortPath(t.cwd)} · done when {check} · try {t.attempts}/{t.maxAttempts} · {taskEnded(t) ? `ended ${relTime(t.finishedAt ?? t.updatedAt)}` : `due ${relTime(t.deadlineAt)}`}
        {t.reason ? ` · ${taskReasonText(t.reason)}` : ''}
      </p>
      {t.sessionId && (
        <div className="task-actions">
          <button className="btn btn-small" onClick={() => navigate(sessionPath(t.sessionId!))}><Icon name="terminal" size={14} /> Worker</button>
        </div>
      )}
    </div>
  );
}
