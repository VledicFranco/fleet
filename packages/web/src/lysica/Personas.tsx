// Who the commander is (V-10): the first step over the canvas while nobody chose (ChooseCommander), and the dialog that
// chooses another, makes one of the owner's own over a built-in one, changes it or removes it (PersonasDialog). Each
// persona wears its built-in persona's pictures (its look). A choice is undone from its toast; a change and a removal too.
import { useEffect, useRef, useState } from 'react';
import type { PersonaChoice } from '@fleet/protocol';
import { canChoose, draftOf, errorText, personas, ui, unanswered, undoTo, unreadable, useCommander, useDraft, type PersonaDraft } from '../data/index.ts';
import { burst, burstFrom, Icon, Modal, useHere, WordsBack } from '../kit/index.ts';
import { Portrait } from './Avatar.tsx';
import { useManifest } from './useLysica.ts';

/** Who a built-in one is, said to the owner: her identity is written to her. */
const WHO: Record<string, string> = { lysica: 'A night-elf warrior. Sharp, warm, a little wicked.', aurora: 'A stargazer. Calm, exact, kind.' };

/** Who she is, short enough for a tile: of one of the owner's, the first sentence they wrote. */
const gist = (p: PersonaChoice): string => {
  const said = p.builtIn ? WHO[p.id] : p.own.identity ? undefined : WHO[p.base];
  if (said) return said;
  const first = p.identity.split('\n')[0].split(/(?<=[.!?])\s/)[0];
  if (first.length <= 140) return first;
  const cut = first.lastIndexOf(' ', 139); // none in a language written without spaces: cut at the letter
  return `${first.slice(0, cut > 0 ? cut : 139)}…`;
};

function LookPortrait({ look, size }: { look: string; size: number }) {
  const manifest = useManifest(look);
  return <Portrait manifest={manifest} size={size} />;
}

async function choose(p: PersonaChoice): Promise<void> {
  const back = undoTo(personas.get(), p.id);
  await personas.choose(p.id);
  burst();
  if (back) ui.undoable(`${p.name} commands your fleet now`, () => personas.choose(back));
  else ui.toast('ok', `${p.name} commands your fleet now`, 'Her next reply is in her own words and voice.');
}

/** The first step while nobody chose (UX.md rule 3): every persona there is, one tap each, and a way to make one. */
export function ChooseCommander() {
  const c = useCommander();
  const [busy, setBusy] = useState<string | null>(null);
  const pick = async (p: PersonaChoice) => {
    setBusy(p.id);
    try { await choose(p); } catch (e) { ui.toast('err', `Could not choose ${p.name}`, errorText(e)); } finally { setBusy(null); }
  };
  return (
    <section className="card onboarding" data-testid="choose-commander">
      <h2><Icon name="moon" size={22} /> Choose your commander</h2>
      <p className="muted onboarding-why">She runs your fleet for you: she starts your agents, keeps an eye on them and talks with you. You can change her, or make your own, at any time.</p>
      <div className="persona-picks">
        {c.personas.map((p) => (
          <button key={p.id} className="persona-pick" disabled={!!busy} onClick={() => void pick(p)} data-testid={`persona-pick-${p.id}`}>
            <LookPortrait look={p.look} size={88} />
            <b>{busy === p.id ? 'Choosing…' : p.name}</b>
            <small className="muted">{gist(p)}</small>
          </button>
        ))}
      </div>
      {c.problem && <p className="hint hint-warn" data-testid="persona-problem">Her persona file {c.problem}</p>}
      <button className="btn persona-make" onClick={() => ui.open({ kind: 'personas', edit: 'new' })} data-testid="persona-make"><Icon name="plus" /> Make your own</button>
    </section>
  );
}

/** Choose, make, change or remove a persona. `edit`: 'new', or a saved persona's id, opens its form. */
export function PersonasDialog({ edit }: { edit?: string }) {
  const c = useCommander();
  const [editing, setEditing] = useState<string | null>(edit ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void personas.load(); }, []);
  const act = async (id: string, f: () => Promise<unknown>) => {
    setBusy(id);
    setError(null);
    try { await f(); } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  const remove = (p: PersonaChoice) => act(p.id, async () => {
    await personas.remove(p.id);
    ui.undoable(`Removed ${p.name}`, () => personas.save({ base: p.base, ...p.own }));
  });

  if (editing !== null) {
    const p = c.personas.find((x) => x.id === editing && !x.builtIn) ?? null;
    return <PersonaForm saved={p} builtIns={c.personas.filter((x) => x.builtIn && !unreadable(x))} onBack={() => (edit ? ui.close() : setEditing(null))} />;
  }
  const baseName = (id: string) => c.personas.find((x) => x.id === id)?.name ?? id;
  return (
    <Modal title="Your commander" icon="moon" onClose={() => ui.close()} testId="personas-dialog" wide>
      <div className="persona-list">
        {c.personas.map((p) => {
          const on = p.id === c.inForce;
          return (
            <div key={p.id} className={`persona-row${on ? ' on' : ''}`} data-testid={`persona-${p.id}`} data-on={on}>
              <LookPortrait look={p.look} size={56} />
              <div className="persona-text">
                <div><b>{p.name}</b>{on && <span className="chip chip-on" data-testid="persona-in-force">{c.chosen ? 'Commands now' : 'Commands until you choose'}</span>}</div>
                <small className="muted">{!p.builtIn ? `Yours, with ${baseName(p.base)}'s pictures` : unreadable(p) ? 'As last read: this release cannot read her now' : 'Built into Fleet'} · voice {p.voice}</small>
                <p className="small">{gist(p)}</p>
              </div>
              <div className="persona-acts">
                {canChoose(c, p) && <button className="btn btn-small btn-primary" disabled={!!busy} onClick={() => void act(p.id, () => choose(p))} data-testid={`persona-choose-${p.id}`}>{busy === p.id ? 'Choosing…' : 'Choose'}</button>}
                {!p.builtIn && <button className="btn btn-small" disabled={!!busy} onClick={() => setEditing(p.id)} data-testid={`persona-edit-${p.id}`}>Edit</button>}
                {!p.builtIn && !on && <button className="btn btn-small" disabled={!!busy} onClick={() => void remove(p)} aria-label={`Remove ${p.name}`} data-testid={`persona-remove-${p.id}`}><Icon name="trash" /></button>}
              </div>
            </div>
          );
        })}
      </div>
      {c.problem && <p className="hint hint-warn" data-testid="persona-problem">Her persona file {c.problem}</p>}
      {error && <div className="error" data-testid="persona-error">{error}</div>}
      <footer className="modal-foot">
        <button className="btn" onClick={() => setEditing('new')} data-testid="persona-new"><Icon name="plus" /> Make your own</button>
      </footer>
    </Modal>
  );
}

/**
 * What is written in one field and not saved: kept as a prompt box's words are, so that a tap beside the form takes nothing.
 * `saved`: what it says without that. A field that was only emptied reads as saved the next time. `lines`: it holds several.
 */
function useKept(box: string, saved = '', lines = false): Kept {
  const [draft, setDraft] = useDraft(box);
  const [kept] = useState(draft !== '');
  const [emptied, setEmptied] = useState(false);
  const value = draft || (emptied ? '' : saved);
  const set = (v: string) => { setEmptied(v === ''); setDraft(v === saved ? '' : v); };
  return {
    value, set, kept,
    over: () => {
      set(saved);
      return () => { if (value === '') setEmptied(true); if (value && value !== saved) setDraft((now) => (now && lines ? `${value}\n${now}` : value)); };
    },
    taken: () => setDraft((now) => (now === value ? '' : now)),
  };
}
interface Kept {
  value: string;
  set: (v: string) => void;
  /** It opened with words that were never saved. */
  kept: boolean;
  /** Shows what is saved again. Gives back how to undo that, with what was written since after it where there is room for both. */
  over: () => () => void;
  /** What it says is saved now: only what was written since is not. */
  taken: () => void;
}
const FIELDS = ['base', 'name', 'identity', 'style', 'voice'] as const;

/** A persona of the owner's: the built-in one it starts from (its pictures, and every field left empty), and its own name,
 *  who she is, how she speaks and her voice. */
function PersonaForm({ saved, builtIns, onBack }: { saved: PersonaChoice | null; builtIns: PersonaChoice[]; onBack: () => void }) {
  const box = `persona.${saved?.id ?? 'new'}`;
  const start = useKept(`${box}.base`, saved?.base ?? builtIns[0]?.id ?? 'lysica'), base = start.value;
  const name = useKept(`${box}.name`, saved?.own.name), identity = useKept(`${box}.identity`, saved?.own.identity, true);
  const style = useKept(`${box}.style`, saved?.own.style, true), voice = useKept(`${box}.voice`, saved?.own.voice);
  const fields = [start, name, identity, style, voice];
  /** Nothing was written in it since it opened. */
  const [asLeft, setAsLeft] = useState(true);
  const write = (f: Kept, v: string) => { f.set(v); setAsLeft(false); };
  const startOver = () => {
    const back = fields.map((f) => f.over());
    setAsLeft(false);
    ui.undoable('Started over', async () => { for (const undo of back) undo(); setAsLeft(true); });
  };
  const here = useHere();
  const [now, setNow] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const from = builtIns.find((b) => b.id === base) ?? builtIns[0];
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !name.value.trim()) return;
    setBusy(true);
    setError(null);
    const draft: PersonaDraft = { base, name: name.value.trim() };
    if (identity.value.trim()) draft.identity = identity.value.trim();
    if (style.value.trim()) draft.style = style.value.trim();
    if (voice.value.trim()) draft.voice = voice.value.trim();
    try {
      const made = await personas.save(draft, saved ? { id: saved.id } : { choose: now });
      for (const f of fields) f.taken();
      // Her id comes from her name: one of that name may have been removed with words about her never saved.
      if ('id' in made) for (const f of FIELDS) draftOf(`persona.${made.id}.${f}`).set('');
      if (here.current) burstFrom(submitRef.current);
      // Changed, she can be put back as she was; new, she is removed from the list.
      if (saved) ui.undoable(`Saved ${draft.name}`, () => personas.save({ base: saved.base, ...saved.own }, { id: saved.id }));
      else ui.toast('ok', now ? `${draft.name} commands your fleet now` : `Saved ${draft.name}`);
      if (here.current) onBack();
    } catch (err) {
      if (here.current) setError(errorText(err));
      else ui.toast('err', unanswered(err) ? `No answer about ${draft.name}` : `${draft.name} was not saved`, errorText(err));
    } finally { setBusy(false); }
  };
  return (
    <Modal title={saved ? `Change ${saved.name}` : 'Make your own commander'} icon="moon" onClose={() => ui.close()} testId="persona-form" wide>
      <form className="form" onSubmit={submit} data-testid="persona-fields">
        {fields.some((f) => f.kept) && <WordsBack shown={asLeft && !busy} onOver={startOver} testId="persona-kept" />}
        <div className="field">
          <span className="field-label">Starts from</span>
          <div className="persona-bases" role="radiogroup" aria-label="Starts from">
            {builtIns.map((b) => (
              <button type="button" key={b.id} role="radio" aria-checked={base === b.id} className={`persona-base${base === b.id ? ' on' : ''}`} onClick={() => write(start, b.id)} data-testid={`persona-base-${b.id}`}>
                <LookPortrait look={b.look} size={44} /><span>{b.name}</span>
              </button>
            ))}
          </div>
          <span className="field-hint">She wears its pictures, and what you leave empty below is its.</span>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="persona-name">Name</label>
          <input id="persona-name" value={name.value} autoFocus maxLength={40} placeholder={from?.name === 'Lysica' ? 'Nova' : 'Vega'} onChange={(e) => write(name, e.target.value)} data-testid="persona-name" />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="persona-identity">Who she is <span className="optional">optional</span></label>
          <textarea id="persona-identity" rows={3} maxLength={4000} value={identity.value} placeholder={from?.identity} onChange={(e) => write(identity, e.target.value)} data-testid="persona-identity" />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="persona-style">How she speaks <span className="optional">optional</span></label>
          <textarea id="persona-style" rows={3} maxLength={4000} value={style.value} placeholder={from?.style} onChange={(e) => write(style, e.target.value)} data-testid="persona-style" />
          <span className="field-hint">Her rules of safety, scope and truth are Fleet's: nothing here changes them.</span>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="persona-voice">Voice <span className="optional">optional</span></label>
          <input id="persona-voice" maxLength={40} value={voice.value} placeholder={from?.voice} autoComplete="off" spellCheck={false} onChange={(e) => write(voice, e.target.value)} data-testid="persona-voice" />
          <span className="field-hint">A Gemini prebuilt voice, such as Kore, Puck or Sulafat.</span>
        </div>
        {!saved && (
          <label className="switch-row">
            <input type="checkbox" className="switch" checked={now} onChange={(e) => setNow(e.target.checked)} data-testid="persona-now" />
            <span><b>She commands now</b><small>Off: she is saved, and you choose her later.</small></span>
          </label>
        )}
        {error && <div className="error" data-testid="persona-form-error">{error}</div>}
        <footer className="modal-foot">
          <button type="button" className="btn" onClick={onBack}>Back</button>
          <button ref={submitRef} className="btn btn-primary" type="submit" disabled={busy || !name.value.trim()} data-testid="persona-save"><Icon name="check" />{busy ? 'Saving…' : 'Save'}</button>
        </footer>
      </form>
    </Modal>
  );
}
