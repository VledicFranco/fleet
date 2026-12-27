// How the owner has workers managed that stand still (ADR-038): whether Lysica is told of them, what the owner prefers, each with the words it
// rests on and since when, and what waits for their tap: a proposal of hers or one Fleet made of their decisions counts for nothing before it.
// Folded under her rules, with how many wait on its line; on a short phone that line is a button beside her name (panel.css). The hub says what counts; this draws it and sends the tap.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { WorkerPreference, WorkersPage } from '@fleet/protocol';
import { WORKER_PREFERENCES } from '@fleet/protocol/browser';
import { errorText, lysicaApi, named, ui } from '../data/index.ts';
import { Icon, relTime, useFleet } from '../kit/index.ts';

/** What may have changed the list without this page: a proposal of hers, a decision of the owner's, another page. */
const CHANGES = /^audit\.(memory\.|preference\.|idle\.switch|card\.answer|suggestion\.|start-again)/;

export function WorkerWishes({ lost }: { lost: boolean }) {
  const fleet = useFleet();
  const [page, setPage] = useState<WorkersPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  /** The one that is being written anew. */
  const [changing, setChanging] = useState<WorkerPreference | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const last = fleet.events.findLast((e) => CHANGES.test(e.kind))?.id ?? 0;
  // A hub of an older release has no such page: then there is nothing here.
  useEffect(() => {
    let moved = false;
    void lysicaApi.workers().then((p) => { if (!moved) setPage(p); }, () => undefined);
    return () => { moved = true; };
  }, [last, fleet.connected]);
  /** Sends one change; the hub answers with the list as it is after it. */
  const send = useCallback(async (what: () => Promise<WorkersPage>, failed: string): Promise<boolean> => {
    setBusy(true);
    try { setPage(await what()); return true; } catch (e) { ui.toast('err', failed, errorText(e)); return false; } finally { setBusy(false); }
  }, []);
  if (!page) return null;
  const off = busy || lost;
  const write = async (e: FormEvent) => {
    e.preventDefault();
    const words = text.trim();
    if (!words || !await send(() => lysicaApi.prefer(words, changing?.id), 'It was not kept')) return;
    setText('');
    setChanging(null);
  };
  return (
    <details className="lys-rules lys-workers" data-testid="lys-workers">
      <summary><Icon name="bot" /> <span className="lys-workers-title">Workers that stand still</span> {page.offers.length > 0 ? <span className="count" data-testid="lys-workers-waits">{page.offers.length}<span className="lys-workers-title"> to confirm</span></span> : page.preferences.length > 0 && <span className="count">{page.preferences.length}</span>}</summary>
      <label className="switch-row">
        <input type="checkbox" className="switch" checked={page.on} disabled={off} onChange={(e) => { const on = e.target.checked; void send(() => lysicaApi.tellHer(on), 'The switch stays as it was'); }} data-testid="lys-idle" />
        <span><b>{named('Tell Lysica of them')}</b><small className="muted">{page.on ? named('On: she decides their next step, up to 12 times an hour and 60 a day.') : 'Off: they wait until you look.'}</small></span>
      </label>
      {page.noMemory ? <p className="muted">This hub keeps no memory, so no preferences either.</p> : (
        <>
          <ul aria-label="How you want workers managed">
            {page.offers.map((o) => (
              <li key={o.id} className="offer" data-testid="lys-offer">
                <p>{o.text}</p>
                <small className="muted">{o.from === 'decisions' ? 'You decided so three times running.' : o.quote ? `You said: «${o.quote}»` : ''}{o.instead ? ` In place of: «${o.instead}»` : ''}</small>
                <div className="row gap"><button className="btn btn-small btn-primary" disabled={off} onClick={() => void send(() => lysicaApi.settleOffer(o.id, true), 'It does not count yet')} data-testid="offer-count">Go by it</button>
                  <button className="btn btn-small" disabled={off} onClick={() => void send(() => lysicaApi.settleOffer(o.id, false), 'It still waits')} data-testid="offer-not-now">Not now</button></div>
              </li>
            ))}
            {page.preferences.map((p) => (
              <li key={p.id} data-testid="lys-preference">
                <p>{p.text}</p>
                <small className="muted">{p.quote ? `You said: «${p.quote}» · ` : ''}since {relTime(p.since)}</small>
                <div className="row gap"><button className="btn btn-small" disabled={off} onClick={() => { setChanging(p); setText(p.text); field.current?.focus(); }} data-testid="preference-change">Change</button>
                  <button className="btn btn-small" disabled={off} onClick={() => void send(() => lysicaApi.takeBack(p.id), 'It still counts')} data-testid="preference-take-back">Take it back</button></div>
              </li>
            ))}
          </ul>
          <form data-testid="preference-form" onSubmit={(e) => void write(e)}>
            <input ref={field} value={text} maxLength={WORKER_PREFERENCES.chars} onChange={(e) => setText(e.target.value)} disabled={off} placeholder="How should workers be managed?" aria-label={changing ? `In place of: ${changing.text}` : 'How you want workers managed'} data-testid="preference-text" />
            <button className="btn btn-small" disabled={off || !text.trim()} data-testid="preference-keep">{changing ? 'Change it' : 'Add'}</button>
            {changing && <button type="button" className="btn btn-small" onClick={() => { setChanging(null); setText(''); }}>Cancel</button>}
          </form>
        </>
      )}
    </details>
  );
}
