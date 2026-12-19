// What waits for the owner, as decision cards (docs/vision.md, the «Decide» test; UX.md rule 2): one shape for a
// permission, a folder's trust, an account out of usage, a setup screen, Lysica's suggestions and a task whose check
// is the owner. Each card says who asks, what, what each answer does, and carries its answers. Pure: the view runs them.
import type { SessionInfo, TaskInfo } from '@fleet/protocol';
import { attention, shortPath } from '../kit/index.ts';

/** What an answer does; the view maps each to one hub call. `open` only shows the session. */
export type Answer = 'approve' | 'deny' | 'trust' | 'handoff' | 'confirm' | 'reject' | 'open';

export interface Option {
  answer: Answer;
  /** Says the outcome, never a bare "Yes". */
  label: string;
  primary?: boolean;
  testId: string;
}

export interface Decision {
  key: string;
  kind: 'permission' | 'trust' | 'gate' | 'limited' | 'suggestion' | 'task';
  /** The session or task that asks. */
  who: string;
  what: string;
  /** What the answers do, in one sentence. Null when the only answer is to open the session. */
  effect: string | null;
  options: Option[];
  sessionId: string | null;
  taskId: number | null;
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

const OPEN: Option = { answer: 'open', label: 'Open', testId: 'need-open' };

/** Blocked agents first (the most expensive state), then tasks, then suggestions; oldest first within each. */
const RANK: Record<Decision['kind'], number> = { permission: 0, limited: 1, trust: 2, gate: 3, task: 4, suggestion: 5 };

/**
 * Every decision that waits for the owner. `sessions` are the live ones (Lysica included, logins excluded by
 * `attention`); `suggestions` counts Lysica's waiting suggestions per session; `tasks` are the active tasks.
 */
export function decisions(sessions: SessionInfo[], suggestions: ReadonlyMap<string, number>, tasks: TaskInfo[]): Decision[] {
  const out: Array<Decision & { at: string }> = [];
  for (const s of sessions) {
    const why = attention(s, suggestions.get(s.id) ?? 0);
    if (!why) continue;
    const answerable = why.kind === 'permission' || why.kind === 'trust' || why.kind === 'limited' ? why.kind : null;
    out.push({
      key: `s-${s.id}`, kind: why.kind, who: s.name, what: why.text, at: s.updatedAt,
      effect: answerable ? EFFECT[answerable] : null,
      options: answerable ? [...SESSION_OPTIONS[answerable], OPEN] : [{ ...OPEN, primary: true }],
      sessionId: s.id, taskId: null, testId: `need-${s.name}`,
    });
  }
  for (const t of tasks) {
    if (t.status !== 'suspended') continue;
    out.push({
      key: `t-${t.id}`, kind: 'task', who: 'Task', what: t.objective, at: t.updatedAt,
      effect: `In ${shortPath(t.cwd)}, try ${t.attempts}/${t.maxAttempts}. ${EFFECT.task}`,
      options: [
        { answer: 'confirm', label: 'Confirm', primary: true, testId: 'task-confirm' },
        { answer: 'reject', label: 'Reject', testId: 'task-reject' },
        ...(t.sessionId ? [{ ...OPEN, label: 'Worker' }] : []),
      ],
      sessionId: t.sessionId, taskId: t.id, testId: 'decision-task',
    });
  }
  return out.sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.at.localeCompare(b.at)).map(({ at: _at, ...d }) => d);
}
