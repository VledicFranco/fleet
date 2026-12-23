// The audit page: every write the owner, Lysica (the supervisor) or Fleet itself made through the hub, newest first,
// with its details.
import { useEffect, useMemo, useState } from 'react';
import type { FleetEvent } from '@fleet/protocol';
import { errorText, get, named, sessionName, useCommander } from '../data/index.ts';
import { compactData, eventText, PageLink, useFleet } from '../kit/index.ts';

type Who = 'all' | 'human' | 'supervisor' | 'system';

/** Who acted, in the owner's words: the API token is always Lysica, the fleet's one supervisor (ADR-008). */
const actorLabel = (a: string): string => (a === 'human' ? 'you' : a === 'supervisor' ? named('Lysica') : a === 'system' ? 'Fleet' : a);

/** Fleet's own name of what was done: beside the words, and on a phone before the details (app.css, .audit). */
const nameOf = (e: FleetEvent): string => e.kind.replace(/^audit\./, '');

export function AuditView() {
  const fleet = useFleet();
  const [events, setEvents] = useState<FleetEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [who, setWho] = useState<Who>('all');
  // Refetch whenever a new audit event reaches the live store.
  const auditCount = useMemo(() => fleet.events.filter((e) => e.kind.startsWith('audit.')).length, [fleet.events]);
  const lastAuditId = useMemo(() => {
    for (let i = fleet.events.length - 1; i >= 0; i--) if (fleet.events[i].kind.startsWith('audit.')) return fleet.events[i].id;
    return 0;
  }, [fleet.events]);

  useEffect(() => {
    let cancelled = false;
    get<{ events: FleetEvent[] }>('/api/audit?limit=300')
      .then((r) => { if (!cancelled) { setEvents(r.events); setError(null); } })
      .catch((e) => { if (!cancelled) setError(errorText(e)); });
    return () => { cancelled = true; };
  }, [auditCount, lastAuditId]);

  // Hers by the name she goes by, so the names are made again when she changes.
  const her = useCommander().name;
  const names = useMemo(() => new Map(fleet.sessions.map((s) => [s.id, sessionName(s)])), [fleet.sessions, her]);
  const rows = [...(events ?? [])].sort((a, b) => b.id - a.id).filter((e) => who === 'all' || (e.actor ?? 'system') === who);
  return (
    <div className="card">
      <div className="section-head">
        <p className="muted small">{named('Every action taken through the hub, by you, by Lysica or by Fleet itself.')}</p>
        <div className="pills" role="radiogroup" aria-label="Filter by who acted">
          {(['all', 'human', 'supervisor', 'system'] as Who[]).map((w) => (
            <button key={w} role="radio" aria-checked={who === w} className={`pill${who === w ? ' on' : ''}`} onClick={() => setWho(w)} data-testid={`audit-filter-${w}`}>{w === 'all' ? 'Everyone' : w === 'human' ? 'You' : w === 'supervisor' ? named('Lysica') : 'Fleet'}</button>
          ))}
        </div>
      </div>
      {error && <div className="error">{error}</div>}
      <table className="table audit" data-testid="audit-log">
        <thead><tr><th>When</th><th>Who</th><th>What</th><th>Session</th><th>Details</th></tr></thead>
        <tbody>
          {rows.map((e) => (
            <tr key={e.id} data-testid="audit-row" data-actor={e.actor ?? 'system'} data-kind={e.kind}>
              <td className="muted small nowrap">{new Date(e.at).toLocaleString()}</td>
              <td><span className={`chip actor-${e.actor ?? 'system'}`} data-testid="audit-actor">{actorLabel(e.actor ?? 'system')}</span></td>
              <td><b>{named(eventText(e))}</b> <span className="muted small mono" data-testid="audit-kind">{nameOf(e)}</span></td>
              <td className={e.sessionId ? undefined : 'audit-none'}>
                {e.sessionId ? <PageLink to={`/session/${encodeURIComponent(e.sessionId)}`}>{names.get(e.sessionId) ?? e.sessionId.slice(0, 8)}</PageLink> : '\u00a0'}
              </td>
              <td className="muted small" data-kind={nameOf(e)}>{compactData(e.data)}</td>
            </tr>
          ))}
          {events && !error && rows.length === 0 && <tr><td colSpan={5} className="muted">Nothing here yet.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
