// Sessions' own git worktrees as the daemon keeps them (N-7, ADR-025). The spawns whose worktree git is still making: an
// update waits for them, a stop ends their git, and the inventory names them so a hub that lost the call keeps their
// place. What becomes of a worktree when its session is removed: decided within the hub's wait, from facts read without
// writing (workdirs/ judges them), then removed after the answer, in the repository's turn, never cut short, and said as
// the event `session.worktree`, once, however it went. Each is noted in removing.json (mode 0600) as its session is
// removed, before anything is read, marked as decided before the answer and again as its deleting begins, so one that a
// stop or a kill cut short is said at the next start for what it was; an update waits for those it notes. Removals in
// one repository (a worktree, then its branch) go one at a time; a spawn waits for none of them, and what only reads
// does not wait.
import fs from 'node:fs';
import path from 'node:path';
import type { SessionInfo, SessionWorktree, SpawnParams, WorktreeFate } from '@fleet/protocol';
import { isAlive, processTable } from '@fleet/terminal';
import { absent, addWorktree, removeWorktree, worktreeFacts, worktreeVerdict, type MadeWorktree } from '../workdirs/index.ts';
import { isWithin, writeJsonAtomic } from '../util.ts';

export interface WorktreesHost {
  readonly roots: string[];
  /** `<data>/removing.json`: the removals under way. */
  readonly file: string;
  /** Only the daemon holding the data dir's lock writes there. */
  mayWrite(): boolean;
  /** The sessions on this node now (a removed one no longer among them). */
  sessions(): Iterable<SessionInfo>;
  /** Whether `pid` is still that session's own claude (`claudeRuns` below; a stand-in in tests). */
  claudeRuns(sessionId: string, pid: number): Promise<boolean>;
  /** The event `session.worktree` of that session. */
  said(session: Pick<SessionInfo, 'id' | 'accountId'>, fate: WorktreeFate): void;
  /** Writes the events still waiting for the hub (outbox.json) now, before removing.json lets go of what they say. */
  saveEvents(): void;
}

/**
 * A removed session's worktree not yet said, as removing.json keeps it. `deciding`: its facts are being read, nothing
 * deleted; `decided`: answered `removing`, nothing deleted yet; `removing`: its deleting has begun (an entry without a
 * phase, from before phases, counts as that).
 */
interface Removal { sessionId: string; accountId: string; path: string; branch: string; tip?: string; phase?: 'deciding' | 'decided' | 'removing' }

/** Whether something is at `p`: only "nothing there" says no; a look that fails otherwise counts as there. */
const present = (p: string) => { try { fs.lstatSync(p); return true; } catch (e) { return !absent(e); } };
const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Whether `pid` is still the session's claude: alive and, where the system lists command lines, naming the session (pids
 * are used again; reaper.ts checks a leftover the same way). Where it cannot tell (Windows), alive is enough: a pid used
 * again keeps a worktree, it never deletes one.
 */
export async function claudeRuns(sessionId: string, pid: number): Promise<boolean> {
  if (!isAlive(pid)) return false;
  const table = await processTable();
  return table.size === 0 || (table.get(pid)?.command ?? '').includes(sessionId);
}

export class Worktrees {
  private readonly stop = new AbortController();
  private readonly spawns = new Set<{ name: string; spawnId?: string }>();
  /** All a stop waits for: the spawns' git and its undoing, decisions, removals. */
  private readonly work = new Set<Promise<unknown>>();
  /** The worktrees whose sessions were removed, until they are settled: a spawn into one is refused. */
  private readonly settling = new Set<string>();
  /** Each repository's last write: the next one waits for it. */
  private readonly queues = new Map<string, Promise<unknown>>();
  private removing: Removal[] = [];
  /** The last claude of each session that runs in a worktree of its own (it can outlive a stop that failed). */
  private readonly pids = new Map<string, number>();

  constructor(private readonly host: WorktreesHost) {}

  /**
   * A spawn's worktree (`cwd`: the folder asked for, resolved; `p.cwd` as the hub wrote it), listed as under way until git has made or refused it.
   * `start` runs the session there, in the same step; what it throws takes the worktree away again, before a stop lets go.
   */
  make<T>(p: Pick<SpawnParams, 'name' | 'spawnId'> & { cwd?: string }, cwd: string, id: string, start: (made: MadeWorktree) => T): Promise<T> {
    const entry = { name: p.name || path.basename(cwd), spawnId: p.spawnId };
    this.spawns.add(entry);
    return this.track((async () => {
      let made: MadeWorktree;
      try {
        made = await addWorktree({ roots: this.host.roots, cwd, given: p.cwd, name: p.name, id, signal: this.stop.signal });
      } finally { this.spawns.delete(entry); }
      try { return start(made); } catch (e) { throw await made.undo(e); }
    })());
  }

  /** What an update waits for: the spawns whose worktree git is making. */
  names(): string[] { return [...this.spawns].map((e) => e.name); }

  /**
   * And the worktrees being decided or removed and not yet said (their branches): an update waits for them too. A stop
   * ends a decision's git, and the forget's answer with it; it does not end a removal's, which one that outlived the
   * node's 20 s to stop would cut short.
   */
  removals(): string[] { return this.removing.map((r) => r.branch); }

  /** The ids of the spawns under way (SpawnParams.spawnId: the page's own, else the hub's), for the inventory. */
  spawnIds(): string[] { return [...this.spawns].flatMap((e) => e.spawnId ?? []); }

  /** The worktree being settled that `cwd` lies in, if any: nothing may start there now. */
  settlingAt(cwd: string): string | null { return [...this.settling].find((p) => isWithin(cwd, p)) ?? null; }

  /** A session changed: the pid of its claude, for the check that it no longer runs when the session is removed. */
  seen(info: SessionInfo): void { if (info.worktree && info.pid) this.pids.set(info.id, info.pid); }

  /**
   * A session was removed (its record is gone already): what becomes of its worktree, if it had one. Resolves once that is
   * decided, `removing` or `kept` (`removed`: its folder was gone), and never rejects; git removes it afterwards, and the
   * event says how that went.
   */
  settle(info: SessionInfo): Promise<WorktreeFate> | undefined {
    const pid = this.pids.get(info.id);
    this.pids.delete(info.id);
    const w = info.worktree;
    if (!w) return undefined;
    this.settling.add(w.path);
    // On record before anything is read: a node killed while it decides (every stop on Windows is a kill) says at its
    // next start that it stays, and an update waits for it.
    this.note({ sessionId: info.id, accountId: info.accountId, path: w.path, branch: w.branch, phase: 'deciding' });
    const inside = [...this.host.sessions()].filter((s) => s.id !== info.id && isWithin(s.cwd, w.path)).map((s) => s.name);
    return this.track(this.decide(info, w, inside, pid));
  }

  /** The node stops: the spawns' git and any decision still reading are ended; removals under way are waited for. Never rejects. */
  async end(): Promise<void> {
    this.stop.abort(new Error('node is shutting down'));
    while (this.work.size) await Promise.allSettled([...this.work]);
  }

  /**
   * At the start: a worktree the last run left being decided or removed is said once and let go, and no git runs on it
   * again: `removed` if its folder is gone, else `kept` if nothing of it had been deleted yet, or `partly`, as far as
   * anyone can tell. Git runs apart from the node (git.ts), so a `git worktree remove` the node did not wait for may still
   * be deleting: `partly` says only where what is left, if anything, is.
   */
  load(): void {
    if (!fs.existsSync(this.host.file)) return;
    let list: Removal[] = [];
    try {
      const v: unknown = JSON.parse(fs.readFileSync(this.host.file, 'utf8'));
      if (!Array.isArray(v)) throw new Error('not a list');
      list = v.filter((r): r is Removal => typeof r?.path === 'string' && typeof r.branch === 'string' && typeof r.sessionId === 'string' && typeof r.accountId === 'string');
    } catch (e) { console.error(`[fleet-node] ${this.host.file} is unreadable (${text(e)}): what it said is lost`); }
    for (const r of list) {
      const gone = !present(r.path);
      const tip = r.tip ? { tip: r.tip } : {};
      const said = gone
        ? { fate: 'removed' as const, reason: `its folder is gone, and the node stopped before it said so; its branch ${r.branch} may stay` }
        : r.phase === 'deciding' || r.phase === 'decided'
          ? { fate: 'kept' as const, reason: `the node stopped before anything of it was deleted; it stays in ${r.path}, and its branch ${r.branch} too` }
          : { fate: 'partly' as const, reason: `the node stopped while it was removed, and git may have gone on removing it: what is left of it, if anything, is in ${r.path}, and its branch ${r.branch} stays` };
      this.host.said({ id: r.sessionId, accountId: r.accountId }, { path: r.path, branch: r.branch, ...said, ...tip });
    }
    this.host.saveEvents();
    this.removing = [];
    this.write();
  }

  private track<T>(p: Promise<T>): Promise<T> {
    this.work.add(p);
    const done = () => { this.work.delete(p); };
    p.then(done, done);
    return p;
  }

  /** Runs `work` once every earlier removal in `repo` has ended, however it ended. */
  private turn<T>(repo: string, work: () => Promise<T>): Promise<T> {
    const run = (this.queues.get(repo) ?? Promise.resolve()).then(work);
    const tail = run.then(() => undefined, () => undefined);
    this.queues.set(repo, tail);
    void tail.then(() => { if (this.queues.get(repo) === tail) this.queues.delete(repo); });
    return run;
  }

  private async decide(info: SessionInfo, w: SessionWorktree, inside: string[], pid: number | undefined): Promise<WorktreeFate> {
    const fate = (x: Pick<WorktreeFate, 'fate' | 'reason' | 'tip'>): WorktreeFate => ({ path: w.path, branch: w.branch, ...x });
    let removing = false;
    try {
      const alive = pid !== undefined && await this.host.claudeRuns(info.id, pid) ? pid : null;
      const facts = await worktreeFacts(w, { roots: this.host.roots, inside, alive, signal: this.stop.signal });
      const tip = facts.status?.tip ?? undefined;
      const v = worktreeVerdict(w, facts);
      if (!v.remove) return this.told(info, fate({ fate: v.fate, reason: v.reason, ...(tip ? { tip } : {}) }));
      removing = true;
      // Decided before the answer: a node killed from here on says at its next start what became of it.
      this.phase(info.id, 'decided', tip ?? null);
      void this.track(this.remove(info, w, v));
      return fate({ fate: 'removing', ...(v.reason ? { reason: v.reason } : {}), ...(tip ? { tip } : {}) });
    } catch (e) {
      return this.told(info, fate({ fate: 'kept', reason: `it could not be decided (${text(e)})` }));
    } finally { if (!removing) this.settling.delete(w.path); }
  }

  private async remove(info: SessionInfo, w: SessionWorktree, v: { deleteBranch: boolean; reason?: string }): Promise<void> {
    let fate: WorktreeFate;
    try {
      fate = await this.turn(w.repo, () => removeWorktree(w, {
        deleteBranch: v.deleteBranch, reason: v.reason, signal: this.stop.signal,
        // Its deleting begins now (Fleet's of the folders one command rebuilds, then git's).
        removing: (tip) => this.phase(info.id, 'removing', tip),
      }));
    } catch (e) {
      fate = { path: w.path, branch: w.branch, fate: present(w.path) ? 'kept' : 'removed', reason: `removing it failed: ${text(e)}` };
    }
    this.told(info, fate);
    this.settling.delete(w.path);
  }

  /** Says what became of a session's worktree, and lets go of its entry only once the event is written down. */
  private told(info: SessionInfo, fate: WorktreeFate): WorktreeFate {
    this.host.said(info, fate);
    this.host.saveEvents();
    this.removing = this.removing.filter((r) => r.sessionId !== info.id);
    this.write();
    return fate;
  }

  private note(r: Removal): void {
    this.removing.push(r);
    this.write();
  }

  private phase(sessionId: string, phase: 'decided' | 'removing', tip: string | null): void {
    this.removing = this.removing.map((r) => (r.sessionId === sessionId ? { ...r, ...(tip ? { tip } : {}), phase } : r));
    this.write();
  }

  private write(): void {
    if (!this.host.mayWrite()) return;
    try {
      if (this.removing.length) writeJsonAtomic(this.host.file, this.removing, 0o600);
      else fs.rmSync(this.host.file, { force: true });
    } catch (e) { console.error(`[fleet-node] could not write ${this.host.file}: ${text(e)}`); }
  }
}
