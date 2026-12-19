// The decision cards at the head of the fleet page: everything that waits for the owner, answered in one tap where
// it stands (UX.md rule 2). The cards are built by decide.ts; this file draws them and sends the answer to the hub.
import { useState } from 'react';
import { errorText, post, ui } from '../data/index.ts';
import { Icon, navigate, type IconName } from '../kit/index.ts';
import type { Answer, Decision } from './decide.ts';

const ICON: Record<Decision['kind'], IconName> = { permission: 'alert', trust: 'shield', gate: 'login', limited: 'gauge', suggestion: 'bot', task: 'check' };

/** The hub call behind each answer. Owner-only routes: the hub decides by the cookie, never by this page. */
async function send(d: Decision, answer: Exclude<Answer, 'open'>): Promise<void> {
  const session = `/api/sessions/${encodeURIComponent(d.sessionId ?? '')}`;
  switch (answer) {
    case 'approve': await post(`${session}/answer`, { choice: 1 }); return;
    case 'deny': await post(`${session}/answer`, { choice: 3 }); return;
    case 'trust': await post(`${session}/trust`); return;
    case 'handoff': await post(`${session}/handoff`, {}); ui.toast('ok', 'Switching account…'); return;
    case 'confirm': await post(`/api/tasks/${d.taskId}/confirm`, { ok: true }); return;
    case 'reject': await post(`/api/tasks/${d.taskId}/confirm`, { ok: false }); return;
  }
}

export function Decisions({ items }: { items: Decision[] }) {
  if (!items.length) return null;
  return (
    <section className="decisions" data-testid="needs-you" aria-label="Needs you">
      <h2><Icon name="alert" /> Needs you <span className="count">{items.length}</span></h2>
      <div className="decision-list">
        {items.map((d, i) => <DecisionCard key={d.key} d={d} index={i} />)}
      </div>
    </section>
  );
}

function DecisionCard({ d, index }: { d: Decision; index: number }) {
  const [busy, setBusy] = useState(false);
  const open = () => { if (d.sessionId) navigate(`/session/${encodeURIComponent(d.sessionId)}`); };
  const choose = async (answer: Answer) => {
    if (answer === 'open') { open(); return; }
    setBusy(true);
    try { await send(d, answer); } catch (e) { ui.toast('err', 'That did not work', errorText(e)); } finally { setBusy(false); }
  };
  return (
    <article className={`card decision decision-${d.kind}`} style={{ ['--i' as string]: index }} data-testid={d.testId} data-kind={d.kind}
      data-status={d.kind === 'task' ? 'suspended' : undefined}>
      <span className="decision-icon"><Icon name={ICON[d.kind]} size={18} /></span>
      <div className="decision-body">
        <p className="decision-what"><b>{d.who}</b> <span title={d.what}>{d.what}</span></p>
        {d.effect && <p className="muted small">{d.effect}</p>}
      </div>
      <div className="decision-options">
        {d.options.map((o) => (
          <button key={o.answer} className={`btn btn-small${o.primary ? ' btn-primary' : ''}`} disabled={busy} onClick={() => void choose(o.answer)} data-testid={o.testId}>
            {o.label}
          </button>
        ))}
      </div>
    </article>
  );
}
