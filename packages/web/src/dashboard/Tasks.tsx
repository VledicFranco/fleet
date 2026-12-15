// The dashboard's task panel (RFC 002 A-4): tasks still running, what each must produce, and how Fleet checks it. A
// task whose check is the owner waits here for Confirm or Reject (UX rule 2: what needs you is answered in place).
// It refreshes whenever a task event reaches the live store.
import { useEffect, useMemo, useState } from 'react';
import type { TaskInfo } from '@fleet/protocol';
import { errorText, get, post, ui } from '../data/index.ts';
import { Icon, navigate, relTime, shortPath, useFleet } from '../kit/index.ts';

/** A task's status in the owner's words (UX rule 8). */
export const TASK_STATUS_TEXT: Record<string, string> = {
  queued: 'waiting for a worker', working: 'working', verifying: 'checking', suspended: 'waits for you',
  solved: 'solved', residual: 'ended unsolved', canceled: 'canceled',
};

/** A task's reason in the owner's words: the hub's closed codes read as sentences; its own sentences pass through. */
export const TASK_REASON_TEXT: Record<string, string> = {
  folder_busy: 'another worker is in that folder', no_account: 'no account with headroom', spawn_failed: 'the worker could not start',
  check_failed: 'the check kept failing', check_unavailable: 'that computer cannot check files yet (update it)',
  worker_exited: 'the worker went away', deadline: 'ran out of time', owner_rejected: 'you rejected it', canceled: 'canceled',
};
export const reasonText = (r: string): string => TASK_REASON_TEXT[r] ?? r.replace(/^refused: (\w+)$/, 'the file could not be checked ($1)');

export function TasksPanel() {
  const fleet = useFleet();
  const [tasks, setTasks] = useState<TaskInfo[]>([]);
  const lastTaskEvent = useMemo(() => {
    for (let i = fleet.events.length - 1; i >= 0; i--) if (fleet.events[i].kind.startsWith('task.')) return fleet.events[i].id;
    return 0;
  }, [fleet.events]);
  useEffect(() => {
    let cancelled = false;
    get<{ tasks: TaskInfo[] }>('/api/tasks?active=1&limit=50')
      .then((r) => { if (!cancelled) setTasks(r.tasks); })
      .catch(() => { /* a hub without tasks: the panel stays hidden */ });
    return () => { cancelled = true; };
  }, [lastTaskEvent]);
  if (!tasks.length) return null;
  return (
    <section className="card panel" data-testid="tasks-panel">
      <div className="section-head"><h2><Icon name="check" /> Tasks <span className="count">{tasks.length}</span></h2></div>
      {tasks.map((t) => <TaskRow key={t.id} t={t} />)}
    </section>
  );
}

function TaskRow({ t }: { t: TaskInfo }) {
  const [busy, setBusy] = useState(false);
  const answer = async (ok: boolean) => {
    setBusy(true);
    try { await post(`/api/tasks/${t.id}/confirm`, { ok }); } catch (e) { ui.toast('err', `Task ${t.id}: that did not work`, errorText(e)); } finally { setBusy(false); }
  };
  const check = t.done.kind === 'file' ? `${t.done.path}${t.done.contains ? ` holds «${t.done.contains}»` : ''}` : 'you confirm';
  return (
    <div className="task-row" data-testid="task-row" data-status={t.status}>
      <div className="task-head">
        <b title={t.objective}>{t.objective.length > 80 ? `${t.objective.slice(0, 79)}…` : t.objective}</b>
        <span className={`badge ${t.status === 'suspended' ? 'badge-warn' : ''}`}>{TASK_STATUS_TEXT[t.status] ?? t.status}</span>
      </div>
      <p className="muted small">
        {shortPath(t.cwd)} · done when {check} · try {t.attempts}/{t.maxAttempts} · due {relTime(t.deadlineAt)}
        {t.reason && t.status !== 'suspended' ? ` · ${reasonText(t.reason)}` : ''}
      </p>
      <div className="task-actions">
        {t.sessionId && <button className="btn btn-small" onClick={() => navigate(`/session/${encodeURIComponent(t.sessionId!)}`)}><Icon name="terminal" size={14} /> Worker</button>}
        {t.status === 'suspended' && (
          <>
            <button className="btn btn-primary btn-small" disabled={busy} onClick={() => void answer(true)} data-testid="task-confirm"><Icon name="check" size={14} /> Confirm</button>
            <button className="btn btn-small" disabled={busy} onClick={() => void answer(false)} data-testid="task-reject"><Icon name="x" size={14} /> Reject</button>
          </>
        )}
      </div>
    </div>
  );
}
