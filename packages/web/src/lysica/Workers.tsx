// How the owner has workers managed that stand still (ADR-038): whether Lysica is told of them, what the owner prefers, each with the words it
// rests on and since when, and what waits for their tap: a proposal of hers or one Fleet made of their decisions counts for nothing before it.
// Folded under her rules, behind her own tab, with how many wait on its line. The hub says what counts; this draws it and sends the tap.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { PreferenceOffer, WorkerPreference, WorkersPage } from '@fleet/protocol';
import { WORKER_PREFERENCES } from '@fleet/protocol/browser';
import { draftOf, errorText, lysicaApi, named, ui, unanswered, useDraft } from '../data/index.ts';
import { AnswerButton, Icon, relTime, useFleet, useSteady } from '../kit/index.ts';

/** What may have changed the list without this page: a proposal of hers, a decision of the owner's, another page. */
const CHANGES = /^audit\.(memory\.|preference\.|idle\.switch|card\.answer|suggestion\.|start-again)/;

/** All that the owner reads of an offer, which their tap answers. */
const reads = (o: PreferenceOffer): string => `${o.id}\n${o.text}\n${o.instead ?? ''}`;
/** What the owner writes here, kept as a prompt box's words are: a new one, or one in the place of another. */
const boxOf = (changing: WorkerPreference | null): string => (changing ? `workers-${changing.id}` : 'workers');

/** What the hub has of it, read again as something may have changed it. Null before its first answer, and on a hub of an older release, which has no such page: then there is nothing here. `again`: a change of this page's did not go through, and what stands here may be from before it. */
export function useWorkerWishes(): { page: WorkersPage | null; setPage: (now: WorkersPage) => void; again: () => void } {
  const fleet = useFleet();
  const [page, setPage] = useState<WorkersPage | null>(null);
  const [failures, setFailures] = useState(0);
  const last = fleet.events.findLast((e) => CHANGES.test(e.kind))?.id ?? 0;
  useEffect(() => {
    let moved = false;
    void lysicaApi.workers().then((p) => { if (!moved) setPage(p); }, () => undefined);
    return () => { moved = true; };
  }, [last, fleet.connected, failures]);
  return { page, setPage, again: useCallback(() => setFailures((n) => n + 1), []) };
}

/** `wishes`: `useWorkerWishes()` of the page around it, which says on her tab how many wait. */
export function WorkerWishes({ lost, wishes: { page, setPage, again } }: { lost: boolean; wishes: ReturnType<typeof useWorkerWishes> }) {
  const [busy, setBusy] = useState(false);
  /** The one that is being written anew. */
  const [changing, setChanging] = useState<WorkerPreference | null>(null);
  const [text, setText] = useDraft(boxOf(changing));
  const field = useRef<HTMLInputElement>(null);
  /** Sends one change; the hub answers with the list as it is after it. Without an answer nobody knows whether it was done: the list, read again, says it. */
  const send = useCallback(async (what: () => Promise<WorkersPage>, failed: string): Promise<boolean> => {
    setBusy(true);
    try { setPage(await what()); return true; } catch (e) { ui.toast('err', unanswered(e) ? 'No answer: it may be done all the same' : failed, errorText(e)); again(); return false; } finally { setBusy(false); }
  }, []);
  // What a tap may be on its way to never moves: one that is over keeps its place a moment, and what is new comes after the others (UX.md rule 2).
  const offers = useSteady(page?.offers ?? [], (o) => o.id, Infinity), preferences = useSteady(page?.preferences ?? [], (p) => String(p.id), Infinity);
  // One that comes in over the field they write in would push it under a phone's keyboard: it stays in sight, as when she asks something (sight.ts).
  useLayoutEffect(() => { const at = field.current; if (at && at === document.activeElement) (at.form ?? at).scrollIntoView({ block: 'nearest' }); }, [offers.length + preferences.length]);
  if (!page) return null;
  const off = busy || lost;
  const write = async (e: FormEvent) => {
    e.preventDefault();
    const words = text.trim(), box = draftOf(boxOf(changing));
    if (off || !words || !await send(() => lysicaApi.prefer(words, changing?.id), 'It was not kept')) return;
    box.set((now) => (now === text ? '' : now)); // what they wrote meanwhile stays
    setChanging(null);
  };
  const change = (p: WorkerPreference) => {
    const box = draftOf(boxOf(p));
    if (!box.get()) box.set(p.text);
    setChanging(p);
    field.current?.focus();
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
            {offers.map(({ item: o, key, gone }) => (
              <li key={key} className={`offer${gone ? ' gone' : ''}`} data-testid={gone ? undefined : 'lys-offer'}>
                <p>{o.text}</p>
                <small className="muted">{o.from === 'decisions' ? 'You decided so three times running.' : o.quote ? `You said: «${o.quote}»` : ''}{o.instead ? ` In place of: «${o.instead}»` : ''}</small>
                <div className="row gap"><AnswerButton answers={reads(o)} className="btn btn-small btn-primary" disabled={off || gone} onClick={() => void send(() => lysicaApi.settleOffer(o, true), 'It does not count yet')} data-testid="offer-count">Go by it</AnswerButton>
                  <AnswerButton answers={reads(o)} className="btn btn-small" disabled={off || gone} onClick={() => void send(() => lysicaApi.settleOffer(o, false), 'It still waits')} data-testid="offer-not-now">Not now</AnswerButton></div>
              </li>
            ))}
            {preferences.map(({ item: p, key, gone }) => (
              <li key={key} className={gone ? 'gone' : undefined} data-testid={gone ? undefined : 'lys-preference'}>
                <p>{p.text}</p>
                <small className="muted">{p.quote ? `You said: «${p.quote}» · ` : ''}since {relTime(p.since)}</small>
                <div className="row gap"><button className="btn btn-small" disabled={off || gone} onClick={() => change(p)} data-testid="preference-change">Change</button>
                  <AnswerButton answers={`${p.id}\n${p.text}`} className="btn btn-small" disabled={off || gone} onClick={() => void send(() => lysicaApi.takeBack(p.id), 'It still counts')} data-testid="preference-take-back">Take it back</AnswerButton></div>
              </li>
            ))}
          </ul>
          <form data-testid="preference-form" onSubmit={(e) => void write(e)}>
            <input ref={field} value={text} maxLength={WORKER_PREFERENCES.chars} onChange={(e) => setText(e.target.value)} placeholder="How should workers be managed?" aria-label={changing ? `In place of: ${changing.text}` : 'How you want workers managed'} data-testid="preference-text" />
            <button className="btn btn-small" disabled={off || !text.trim()} data-testid="preference-keep">{changing ? 'Change it' : 'Add'}</button>
            {changing && <button type="button" className="btn btn-small" onClick={() => { setText(''); setChanging(null); }}>Cancel</button>}
          </form>
        </>
      )}
    </details>
  );
}
