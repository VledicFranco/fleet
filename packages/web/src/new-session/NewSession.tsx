// "New session" dialog. Everything has a working default, so the shortest path is: open, pick a repo,
// Start. The repo picker lists the folders on that computer (recently used first, then git repos by
// last activity); it also accepts a typed path. Optional: vault secrets, and which browser the session works in (VaultFields.tsx),
// and a git worktree of its own (N-7).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AccountInfo, NodeInfo, SessionInfo, WorkdirItem } from '@fleet/protocol';
import { errorText, get, recentCwds, rememberCwd, ui, useDraft, useSaved } from '../data/index.ts';
import { accountRefused, baseName, browserProblem, COPY_GOES, Icon, Kbd, Modal, navigate, outOfUsage, PLAN_ENDED, relTime, shortPath, burstFrom, usageNow, usageOld, usageRead, useHere, vaultSpawnFields, WordsBack, worktreeProblem, type BrowserChoice } from '../kit/index.ts';
import { another, begun, inBox, keepUnsent, LOST, NoAnswer, opens, putInBox, started, taken, WORDS, type Doubt, type Unsent } from './start.ts';
import { useVaultChoices, VaultFields } from './VaultFields.tsx';

export const MODELS: Array<{ value: string; label: string; hint: string }> = [
  { value: '', label: 'Default', hint: 'Whatever the account uses by default' },
  { value: 'fable', label: 'Fable', hint: 'Most capable' },
  { value: 'opus', label: 'Opus', hint: 'Deep work' },
  { value: 'sonnet', label: 'Sonnet', hint: 'Balanced' },
  { value: 'haiku', label: 'Haiku', hint: 'Fast and light on usage' },
];
export const MODES: Array<{ value: string; label: string }> = [
  { value: 'default', label: 'Ask before edits and commands' },
  { value: 'acceptEdits', label: 'Accept file edits, ask for commands' },
  { value: 'plan', label: 'Plan only (no changes)' },
  { value: 'auto', label: 'Auto (Claude decides what is safe)' },
  { value: 'dontAsk', label: 'Never ask (deny what is not pre-approved)' },
];

/** Said of the newest of these starts, which nobody answered. */
const noAnswer = (these: Doubt[]) => `No answer came back about ${these.at(-1)!.name}: if it started, it is on the map. Look there before you start it again.${notThat(these)}`;
/** Who looks for it by its name would take that one for it. */
const notThat = (these: Doubt[]) => (another(these) ? ` The ${these.at(-1)!.name} there now is another one.` : '');

/** Said of words that the session of this start has. */
const hasThem = (d: Doubt) => `${d.name} started after all, with these words`;

interface Option { path: string; name: string; sub: string; git: boolean; tag?: 'recent' | 'root'; mtime?: number }

export function NewSessionDialog({ nodes, accounts, sessions, initialNodeId, initialProfile }: { nodes: NodeInfo[]; accounts: AccountInfo[]; sessions: SessionInfo[]; initialNodeId?: string; initialProfile?: string }) {
  const [savedNode, saveNode] = useSaved('ns.node', '');
  const firstOnline = nodes.find((n) => n.online) ?? nodes[0];
  /** Where the words that are back in the form were for, of a start that nobody answered: they are not one tap from starting elsewhere. What it was opened on now goes first. */
  const [wasFor] = useState(opens);
  const start = initialNodeId ?? (wasFor && nodes.some((n) => n.id === wasFor.nodeId) ? wasFor.nodeId : nodes.some((n) => n.id === savedNode && n.online) ? savedNode : firstOnline?.id ?? '');
  const [nodeId, setNodeIdRaw] = useState(start);
  const node = nodes.find((n) => n.id === nodeId);
  /** The folder offered on a computer: the one those words were for, or the last one used there, else its first root (e.g. ~/Repositories). */
  const offered = (id: string) => (wasFor?.nodeId === id ? wasFor.cwd : recentCwds(id)[0]) ?? nodes.find((n) => n.id === id)?.roots[0] ?? '';

  const [accountId, setAccountId] = useState('');
  // There from the first drawing on. Written after it, it took the choice of the whole field away (below), and what the owner typed stood behind it: two paths in one.
  const [cwd, setCwd] = useState(() => offered(nodeId));
  const [typed, setTyped] = useState(false);
  const [items, setItems] = useState<WorkdirItem[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const [name, setName] = useState('');
  const [savedModel, setModel] = useSaved('ns.model', '');
  // Earlier pages kept «custom» for «Other…» without its id: that names no model.
  const model = savedModel === 'custom' ? '' : savedModel;
  const kept = MODELS.some((m) => m.value === model) ? null : model;
  // «Other…» and the id written there: as the owner left them, until they touch them here. An id is kept once a session started with it.
  const [other, setOther] = useState<boolean | null>(null);
  const [typedModel, setTypedModel] = useState<string | null>(null);
  const isCustom = other ?? kept !== null;
  const customModel = typedModel ?? kept ?? '';
  const [mode, setMode] = useSaved('ns.mode', 'default');
  const [autoRotate, setAutoRotate] = useSaved('ns.autoRotate', true);
  // Kept as every prompt box's text is: a wrong tap closes the form and takes no words. While they are on their way they are
  // only shown here, so a form opened meanwhile for the next session begins empty.
  const [prompt, setPrompt] = useDraft(WORDS);
  useDraft(LOST);
  /** The starts they went with that nobody answered: they may be read already. */
  const inIt = inBox(), { doubts } = inIt, came = taken(inIt);
  const [sending, setSending] = useState<string | null>(null);
  /** What the owner wrote in it last: other words in it are from before, or were put back. */
  const [wrote, setWrote] = useState('');
  const asLeft = prompt !== '' && prompt !== wrote;
  /** How many starts were asked for in this form. */
  const starts = useRef(0);
  // Secrets and the browser start empty every time: a grant is decided per session, never remembered (UX rule 12). A browser
  // the owner just asked for, to log in to an account there (E-5), is that decision.
  const [secrets, setSecrets] = useState<string[]>([]);
  // Opened from a session's browser («Add an agent to this browser»), it starts in that one: that press is the decision too.
  const [browser, setBrowser] = useState<BrowserChoice>(() => {
    const d = ui.get().dialog, join = d?.kind === 'new-session' ? d.join : undefined;
    return initialProfile ? { mode: 'profile', name: initialProfile } : join ? { mode: 'shared', join } : { mode: 'own' };
  });
  const vaultChoices = useVaultChoices();
  // Off every time too: remembered, the next session's work would land on a branch nobody asked for (UX rule 5).
  const [worktree, setWorktree] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The name of the start whose request failed without an answer, while it is waited for. */
  const [waits, setWaits] = useState('');
  /** Why the last start asked for here did not go: the hub's refusal or, of one nobody answered, that, until its session is there. */
  const [failed, setFailed] = useState<{ refused: string } | { about: Doubt[] } | null>(null);
  const error = !failed ? null : 'refused' in failed ? failed.refused : begun(failed.about.at(-1)?.id) ? null : noAnswer(failed.about);
  /** A refusal says nothing of the start before it, which nobody answered: that is said over the words. */
  const over = asLeft || (failed !== null && 'refused' in failed && doubts.length > 0);
  /** The line over them has its place from when it is first needed. */
  const lined = useRef(false);
  lined.current ||= over;
  const submitRef = useRef<HTMLButtonElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  // On a phone the form is longer than the screen, and what refused the start would open below it.
  useEffect(() => { if (failed) errorRef.current?.scrollIntoView({ block: 'nearest' }); }, [failed]);
  const cwdRef = useRef<HTMLInputElement>(null);
  const here = useHere();

  /** Another computer has other accounts and folders. */
  const setNodeId = (id: string) => {
    saveNode(id);
    if (id === nodeId) return;
    setNodeIdRaw(id);
    setAccountId('');
    // Another computer's session cannot share its browser with one here.
    if (browser.mode === 'shared') setBrowser({ mode: 'own' });
    setTyped(false);
    setCwd(offered(id));
  };
  // Opened while the page still learns its computers, it starts from one as soon as it is known.
  useLayoutEffect(() => {
    if (nodeId || !start) return;
    setNodeIdRaw(start);
    if (!typed) setCwd(offered(start));
  }, [nodeId, start]);
  // The whole folder is chosen, so that what is typed takes its place. Not under a finger: the keyboard would come up over the form before anything is asked for.
  useLayoutEffect(() => { if (!typed && matchMedia('(pointer: fine)').matches) cwdRef.current?.select(); }, [nodeId === '']);

  useEffect(() => {
    if (!nodeId) return;
    let cancelled = false;
    const q = typed ? cwd.trim() : '';
    const t = setTimeout(() => {
      get<{ items?: WorkdirItem[]; dirs: string[] }>(`/api/workdirs?nodeId=${encodeURIComponent(nodeId)}&q=${encodeURIComponent(q)}`)
        .then((r) => { if (!cancelled) setItems(r.items ?? r.dirs.map((p) => ({ path: p, name: baseName(p), git: false, root: false, parent: '', mtime: 0 }))); })
        .catch(() => { if (!cancelled) setItems([]); });
    }, typed ? 140 : 0);
    return () => { cancelled = true; clearTimeout(t); };
  }, [nodeId, cwd, typed]);

  const options = useMemo<Option[]>(() => {
    // Next to the name: where it sits under the root (`apps/`), or the root's own path. Never the whole path again.
    const toOpt = (d: WorkdirItem, tag?: Option['tag']): Option => ({ path: d.path, name: d.name, sub: d.root ? shortPath(d.path) : d.parent ? `in ${d.parent}/` : '', git: d.git, tag: tag ?? (d.root ? 'root' : undefined), mtime: d.mtime });
    if (typed && cwd.trim()) return items.slice(0, 60).map((d) => toOpt(d));
    const byPath = new Map(items.map((d) => [d.path, d]));
    const recents = recentCwds(nodeId).map((p) => { const d = byPath.get(p); return d ? toOpt(d, 'recent') : { path: p, name: baseName(p), sub: shortPath(p), git: false, tag: 'recent' as const }; });
    const seen = new Set(recents.map((r) => r.path));
    const roots = items.filter((d) => d.root && !seen.has(d.path)).map((d) => toOpt(d, 'root'));
    const rest = items.filter((d) => !d.root && !seen.has(d.path)).slice(0, 80).map((d) => toOpt(d));
    return [...recents, ...roots, ...rest];
  }, [items, typed, cwd, nodeId]);
  useEffect(() => { setHi(typed && options.length ? 0 : -1); }, [options, typed]);

  const pick = (o: Option) => { setCwd(o.path); setTyped(false); setListOpen(false); };
  const onCwdKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setListOpen(true); setHi((i) => Math.min(options.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter' && listOpen && hi >= 0 && options[hi]) { e.preventDefault(); pick(options[hi]); }
    else if (e.key === 'Escape' && listOpen) { e.preventDefault(); setListOpen(false); }
  };

  const ready = accounts.filter((a) => a.nodeId === nodeId && a.status === 'ready');
  /** Logged in and used up: another login is not what it lacks. */
  const spent = accounts.filter((a) => a.nodeId === nodeId && a.status === 'depleted').map((a) => (accountRefused(a) ? `${a.name} cannot be used (${PLAN_ENDED})` : `${a.name} is ${outOfUsage(a)}`)).join(', ');
  const derivedName = useMemo(() => {
    const base = baseName(cwd.trim()) || 'session';
    const taken = new Set(sessions.filter((s) => s.state !== 'exited').map((s) => s.name));
    if (!taken.has(base)) return base;
    for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
  }, [cwd, sessions]);
  const selected = items.find((d) => d.path === cwd.trim());
  const sessionName = (id: string) => sessions.find((s) => s.id === id)?.name ?? id.slice(0, 8);
  /** A session needs an account that is logged in there: said with the way to add one before the folder, for the form may wait for it. */
  const noAccount = node?.online && ready.length === 0 ? `No account is ready on ${node.name}.` : null;
  /** Why it cannot start: said beside Start, which is always in sight. */
  const blocked = !node ? 'No computer is connected.' : !node.online ? `${node.name} is offline.` : noAccount !== null ? noAccount : !cwd.trim() ? 'Choose a folder.'
    : isCustom && !customModel.trim() ? 'Write the model\'s id, or pick one above.'
    : browserProblem(browser, vaultChoices.profiles, nodeId, sessionName, sessions) ?? worktreeProblem(worktree, node);

  const write = (words: string) => { setWrote(words); if (words) setPrompt(words); else putInBox({ words, doubts: [] }); };
  const startOver = () => {
    const was = inBox(), at = starts.current;
    write('');
    ui.undoable('Started over', async () => {
      const since = inBox().words;
      // Another form's words are another session's, and so are those a start of this one went with.
      if (since && (!here.current || starts.current !== at)) {
        const has = keepUnsent(was) ? undefined : taken(was);
        ui.toast('ok', has ? hasThem(has) : 'Kept for your next New session');
        return;
      }
      putInBox(was);
      if (since) setPrompt(`${was.words}\n${since}`);
    });
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy || blocked) return;
    setBusy(true);
    setFailed(null);
    const words = prompt, called = name.trim() || derivedName;
    starts.current++;
    setSending(words);
    putInBox({ words: '', doubts: [] });
    const goTo = (s: SessionInfo) => () => navigate(`/session/${encodeURIComponent(s.id)}`);
    const tell = (s: SessionInfo) => ui.made(`${s.name} started`, goTo(s));
    try {
      const body: Record<string, unknown> = { nodeId, cwd: cwd.trim(), permissionMode: mode, autoRotate, name: called };
      if (accountId) body.accountId = accountId;
      const m = isCustom ? customModel.trim() : model;
      if (m) body.model = m;
      if (words.trim()) body.prompt = words;
      if (worktree) body.worktree = true;
      Object.assign(body, vaultSpawnFields(secrets, browser));
      const s = await started(body, () => setWaits(called), tell);
      rememberCwd(nodeId, cwd.trim());
      if (isCustom) setModel(m);
      if (!here.current) { tell(s); return; }
      burstFrom(submitRef.current);
      ui.close();
      goTo(s)();
    } catch (err) {
      const lost = err instanceof NoAnswer;
      if (lost) rememberCwd(nodeId, cwd.trim()); // its words come back, and they were for that folder
      const unsent: Unsent = { words, doubts: lost ? [...doubts, { words, name: called, id: err.id, at: { nodeId, cwd: cwd.trim() } }] : doubts };
      if (here.current) {
        // «Start over» undone while these were on their way: that is another session's, and stays where there were none.
        const since = inBox();
        if (words && since.words) keepUnsent(since);
        if (words) putInBox(unsent);
        setFailed(lost ? { about: unsent.doubts } : { refused: errorText(err) });
        return;
      }
      const why = lost ? `If it started, it is on the map.${notThat(unsent.doubts)}` : errorText(err).replace(/[^.!?]$/, '$&.');
      ui.toast('err', lost ? `No answer about ${called}` : `${called} did not start`, keepUnsent(unsent) ? `${why} What you wrote is kept for your next New session.` : why);
    } finally {
      setSending(null);
      setWaits('');
      setBusy(false);
    }
  };

  return (
    <Modal title="New session" icon="terminal" onClose={() => ui.close()} wide testId="new-session-dialog">
      <form className="form" data-testid="ns-form" onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); } }}>
        {nodes.length > 1 && (
          <div className="field">
            <span className="field-label">Computer</span>
            <div className="pills" role="radiogroup">
              {nodes.map((n) => (
                <button key={n.id} type="button" role="radio" aria-checked={n.id === nodeId} className={`pill${n.id === nodeId ? ' on' : ''}`} disabled={!n.online} onClick={() => setNodeId(n.id)} data-testid={`ns-node-${n.name}`}>
                  <i className={`dot ${n.online ? 'dot-ok' : 'dot-off'}`} />{n.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {noAccount !== null && (
          <div className="callout" data-testid="ns-no-account">
            <Icon name="user" />
            <span><b>{noAccount}</b> {spent ? `${spent}.` : 'A session needs a logged-in Claude account.'}</span>
            <button type="button" className="btn btn-primary btn-small" onClick={() => ui.open({ kind: 'add-account', nodeId })} data-testid="ns-add-account">Add an account</button>
          </div>
        )}

        <div className="field">
          <label className="field-label" htmlFor="ns-cwd">Folder</label>
          <div className="combo">
            <span className="combo-icon"><Icon name={selected?.git ? 'git' : 'folder'} /></span>
            <input id="ns-cwd" ref={cwdRef} className="mono" value={cwd} autoComplete="off" spellCheck={false} placeholder="Pick a repo or type a path" role="combobox" aria-expanded={listOpen} aria-controls="ns-cwd-list"
              onChange={(e) => { setCwd(e.target.value); setTyped(true); setListOpen(true); }}
              onMouseDown={() => setListOpen(true)} onBlur={() => setListOpen(false)} onKeyDown={onCwdKey} data-testid="ns-cwd" />
            <button type="button" className="combo-toggle" tabIndex={-1} aria-label="Show folders" onMouseDown={(e) => { e.preventDefault(); cwdRef.current?.focus(); setListOpen((v) => !v); }} data-testid="ns-cwd-toggle"><Icon name="chevron" /></button>
            {listOpen && (
              <ul className="combo-list" id="ns-cwd-list" role="listbox" onMouseDown={(e) => e.preventDefault()} data-testid="ns-cwd-list">
                {options.map((o, i) => (
                  <li key={`${o.tag ?? ''}:${o.path}`} role="option" aria-selected={i === hi} className={`combo-opt${i === hi ? ' hi' : ''}`} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(o); }} data-testid="ns-cwd-option">
                    <Icon name={o.git ? 'git' : 'folder'} />
                    <span className="combo-name">{o.name}</span>
                    <span className="combo-sub">{o.sub}</span>
                    {o.tag === 'recent' && <span className="tag">recent</span>}
                    {o.tag === 'root' && <span className="tag">whole folder</span>}
                    {!o.tag && o.mtime ? <span className="combo-time">{relTime(new Date(o.mtime).toISOString())}</span> : null}
                  </li>
                ))}
                {options.length === 0 && <li className="combo-empty">No folder matches. A full path under {node?.roots.map(shortPath).join(', ') || 'the allowed roots'} also works.</li>}
              </ul>
            )}
          </div>
          <span className="field-hint">{node ? <>Folders under {node.roots.map(shortPath).join(', ')} on {node.name}.</> : null}</span>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="ns-prompt">First prompt <span className="optional">optional</span></label>
          {lined.current && <WordsBack shown={over && !busy} says={came ? `${hasThem(came)}.` : doubts.length ? noAnswer(doubts) : undefined} onOver={startOver} testId="ns-kept" />}
          <textarea id="ns-prompt" rows={3} value={sending ?? prompt} readOnly={busy} onChange={(e) => write(e.target.value)} placeholder="What should Claude do? Leave empty to just open the session." data-testid="ns-prompt" />
        </div>

        <div className="field">
          <span className="field-label">Model</span>
          <div className="pills" role="radiogroup">
            {MODELS.map((m) => (
              <button key={m.value} type="button" role="radio" aria-checked={!isCustom && model === m.value} title={m.hint} className={`pill${!isCustom && model === m.value ? ' on' : ''}`} onClick={() => { setTypedModel(customModel); setOther(false); setModel(m.value); }} data-testid={`ns-model-${m.value || 'default'}`}>{m.label}</button>
            ))}
            <button type="button" role="radio" aria-checked={isCustom} className={`pill${isCustom ? ' on' : ''}`} onClick={() => setOther(true)} data-testid="ns-model-custom">Other…</button>
            {isCustom && <input className="mono grow" value={customModel} onChange={(e) => { setOther(true); setTypedModel(e.target.value); }} aria-label="The model's id" placeholder="full model id" autoFocus={other === true} data-testid="ns-model" />}
          </div>
        </div>

        <div className="fields-3">
          <label>Account
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)} data-testid="ns-account">
              <option value="">Automatic: the one with most headroom</option>
              {ready.map((a) => { const { week } = usageNow(a, Date.now()); return <option key={a.id} value={a.id}>{a.name}{week === null ? '' : ` · week ${Math.round(week)}% used${usageOld(a, Date.now()) ? `, ${usageRead(a)}` : ''}`}</option>; })}
            </select>
          </label>
          <label>Permissions
            <select value={mode} onChange={(e) => setMode(e.target.value)} data-testid="ns-mode">
              {MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </label>
          <label>Name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={derivedName} maxLength={64} data-testid="ns-name" />
          </label>
        </div>

        <VaultFields nodeId={nodeId} nodeName={node?.name ?? 'that computer'} available={vaultChoices.secrets} profiles={vaultChoices.profiles} sessions={sessions}
          secrets={secrets} setSecrets={setSecrets} browser={browser} setBrowser={setBrowser} />

        {(node?.worktrees || worktree) && (
          <label className="switch-row">
            <input type="checkbox" className="switch" checked={worktree} onChange={(e) => setWorktree(e.target.checked)} data-testid="ns-worktree" />
            <span>
              <b>Work in a separate copy of the repository</b>
              <small title={`Removing the session removes it ${COPY_GOES}`}>A git worktree on a new branch, from the last commit. It goes with the session once its work is in the main branch; until then it stays, and Fleet says where.</small>
              {worktree && <small data-testid="ns-worktree-more">The folder must be in a git repository. What one command rebuilds, such as node_modules, goes with the copy, with anything put in there by hand; any other file git ignores, such as the pages its browser opened, keeps it.</small>}
            </span>
          </label>
        )}

        <label className="switch-row">
          <input type="checkbox" className="switch" checked={autoRotate} onChange={(e) => setAutoRotate(e.target.checked)} data-testid="ns-autorotate" />
          <span>
            <b>Keep going when the account runs out</b>
            <small>{ready.length > 1 ? 'Moves the session to another account with headroom and continues the same conversation.' : 'Add a second account and Fleet will move the session to it automatically.'}</small>
          </span>
        </label>

        {error && <div ref={errorRef} className="error" role="alert" data-testid="form-error">{error}</div>}

        <footer className="modal-foot form-foot" data-testid="ns-foot">
          {waits ? <span className="foot-why" role="status" data-testid="ns-waits">No answer about {waits} yet. Keep this page open.</span>
            : blocked !== null ? <span className="foot-why hint-warn" role="status" data-testid="ns-why">{blocked}</span>
            : <span className="foot-summary" title={cwd.trim()}>{name.trim() || derivedName} · {shortPath(cwd.trim()) || 'no folder'}</span>}
          <button type="button" className="btn" onClick={() => ui.close()}>Cancel</button>
          <button ref={submitRef} className="btn btn-primary btn-glow" type="submit" disabled={busy || !!blocked} data-testid="ns-submit">
            <Icon name="bolt" />{busy ? (worktree ? 'Copying the repository…' : 'Starting…') : 'Start session'} <Kbd>⌘↵</Kbd>
          </button>
        </footer>
      </form>
    </Modal>
  );
}
