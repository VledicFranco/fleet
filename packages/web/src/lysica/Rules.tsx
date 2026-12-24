// What she does without asking (H-10): the owner's standing rules, each in the very words they granted, how much of its limit is used
// and when it ends, with the way to take it back. Folded under her switch on every screen, also while she is asleep. The hub decides
// what a rule covers and who may take one back; this draws what it says.
import { useState } from 'react';
import type { StandingRule } from '@fleet/protocol';
import { give, named, notCounted, stillAsked, TAKING_BACK, ui } from '../data/index.ts';
import { Icon, relTime } from '../kit/index.ts';

/** How far it went, or why it does nothing now. */
export function ruleState(r: StandingRule): string {
  if (r.problem === 'no-limit') return 'It has no limit, so it does nothing: you are asked.';
  if (r.problem === 'changed') return 'It would read otherwise now, so it does nothing: you are asked.';
  if (r.problem === 'not-allowed') return named('Lysica may end no worker there now, so it does nothing: you are asked. It works again with «drives every worker» on.');
  return `${r.used} of ${r.limit?.perDay ?? 0} done in the last 24 hours · ends ${relTime(r.endsAt)}`;
}

export function StandingRules({ rules }: { rules: readonly StandingRule[] }) {
  if (!rules.length) return null;
  return (
    <details className="lys-rules" data-testid="lys-rules">
      <summary><Icon name="sliders" /> {named('What Lysica does without asking')} <span className="count">{rules.length}</span></summary>
      <ul>{rules.map((r) => <Rule key={r.id} r={r} />)}</ul>
    </details>
  );
}

function Rule({ r }: { r: StandingRule }) {
  const [busy, setBusy] = useState(false);
  const takeBack = async () => {
    setBusy(true);
    try {
      const { underWay } = await give<{ underWay: number }>(`/api/rules/${encodeURIComponent(r.id)}/take-back`);
      ui.toast('ok', 'Taken back: you are asked again', underWay ? `${underWay} under it ${underWay === 1 ? 'was' : 'were'} on the way already.` : undefined);
    } catch (e) { await notCounted(e, stillAsked.rule(r.id), undefined, TAKING_BACK); } finally { setBusy(false); }
  };
  return (
    <li className={r.problem ? 'idle' : undefined} data-testid="lys-rule">
      <p>{r.words}</p>
      <div className="row between gap"><small className="muted" data-testid="lys-rule-state">{ruleState(r)}</small>
        <button className="btn btn-small" disabled={busy} onClick={() => void takeBack()} data-testid="rule-take-back">Take it back</button></div>
    </li>
  );
}
