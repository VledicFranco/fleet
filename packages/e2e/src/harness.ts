// E2E harness: real hub + node processes (each node = a simulated computer with its own data dir and
// workdir root), driven through the real HTTP/WS surfaces. Claude Code is the fake-claude binary unless
// FLEET_LIVE=1 (see live.spec.ts).
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { FleetEvent, FleetState, AccountInfo, SessionInfo } from '@fleet/protocol';
import type { Page } from '@playwright/test';

export const FLEET_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
export const FAKE_CLAUDE = path.join(FLEET_ROOT, 'packages/fake-claude/bin/fake-claude.mjs');
/** How long the harness waits for what has to come: it only ends a hang (playwright.config.ts says the same of `expect`). */
const HANG_MS = 60_000;
/** The same for a release: it builds a checkout, tries it and starts the hub and the nodes from it. A whole test with one takes 25 s on a quiet computer; on less than a core the wait alone took over 90. */
export const RELEASE_MS = 240_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
}

/**
 * The browser a session of this suite opens (FLEET_BROWSER, W-1): the one the shell names, else the Chromium that the node's own
 * `@playwright/mcp` looks for where it is installed (local CI's image, GitHub's CI, `npx playwright install chromium`), else
 * none named, which is Playwright MCP's default: the computer's Chrome. Only browser.spec.ts opens one.
 * Where it was found is said too (PLAYWRIGHT_BROWSERS_PATH), unless the shell says it (local CI's image does): Playwright looks
 * under the home folder, and this suite gives its nodes a home of their own, where a session would find none (GitHub's CI).
 */
function sessionBrowser(): Record<string, string> {
  if (process.env.FLEET_BROWSER?.trim()) return {};
  try {
    const node = createRequire(path.join(FLEET_ROOT, 'packages/node/package.json'));
    const core = createRequire(node.resolve('@playwright/mcp/package.json'))('playwright-core') as { chromium: { executablePath(): string } };
    const found = core.chromium.executablePath();
    return fs.existsSync(found) ? { FLEET_BROWSER: 'chromium', ...browsersFolder(found, process.env.PLAYWRIGHT_BROWSERS_PATH) } : {};
  } catch { return {}; }
}

/** The folder Playwright keeps its browsers in, by where one of them lies (the last `…/chromium-<revision>/…` of its path), as the setting that names it; nothing where `said` names one already, or the path has no such part. */
export function browsersFolder(executable: string, said: string | undefined): Record<string, string> {
  const at = executable.search(/[\\/]chromium-\d+(?=[\\/])(?!.*[\\/]chromium-\d+[\\/])/);
  return said?.trim() || at < 1 ? {} : { PLAYWRIGHT_BROWSERS_PATH: executable.slice(0, at) };
}

export interface NodeHandle { name: string; proc: ChildProcess | null; dataDir: string; root: string; log: string; env: Record<string, string> }

/** Run the hub and every node under fleet-keeper (ADR-006), building releases from `repo`. */
export interface KeeperOptions { repo: string; watchMs?: number; releaseBranch?: string }

/** How long the hub treats the owner as typing after their last input here (production: 10 s). */
export const HUMAN_ACTIVE_MS = 1500;
/** Waits until a supervisor may act again after the owner's last input (the hub answers 409 before that). */
export const humanWindowPassed = () => sleep(HUMAN_ACTIVE_MS + 300);
/** The environment without the owner's Gemini key (the e2e suite never spends it). */
function withoutGemini(env: NodeJS.ProcessEnv): Record<string, string> {
  const { GEMINI_API_KEY: _key, ...rest } = env;
  return rest as Record<string, string>;
}

export class Fleet {
  readonly apiToken = 'e2e-api-token';
  readonly ownerToken = 'e2e-owner-token';
  readonly nodeToken = 'e2e-node-token';
  hub: ChildProcess | null = null;
  hubEnv: Record<string, string> = {};
  readonly nodes = new Map<string, NodeHandle>();
  port = 0;
  keeper: KeeperOptions | null = null;

  private constructor(readonly dir: string, readonly claudeBin: string) {}

  /** The keeper's environment: its data (state and releases) inside this fleet's temp dir. */
  private keeperEnv(): Record<string, string> {
    if (!this.keeper) return {};
    return {
      FLEET_KEEPER_DATA: path.join(this.dir, 'keeper'), FLEET_KEEPER_REPO: this.keeper.repo,
      FLEET_KEEPER_WATCH_MS: String(this.keeper.watchMs ?? 2000), FLEET_RELEASE_BRANCH: this.keeper.releaseBranch ?? 'main',
    };
  }

  /** The bin to start: the process itself, or fleet-keeper running it. */
  private bin(role: 'hub' | 'node'): string[] {
    return this.keeper ? ['packages/keeper/bin/fleet-keeper.mjs', role] : [`packages/${role}/bin/fleet-${role}.mjs`];
  }

  get url(): string { return `http://127.0.0.1:${this.port}`; }

  /** `chosen`: the persona the owner chose before this fleet started (V-10). Lysica unless a spec says otherwise; null
   *  leaves the choice to the page, which then asks it first over the canvas. `dir`: its temp folder, which must not be there yet, instead of one with a
   *  random name. */
  static async start(opts: { nodes: string[]; claudeBin?: string; nodeEnv?: Record<string, string>; hubEnv?: Record<string, string>; keeper?: KeeperOptions; chosen?: string | null; dir?: string } = { nodes: ['alpha'] }): Promise<Fleet> {
    if (opts.dir) fs.mkdirSync(opts.dir);
    const dir = opts.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-e2e-'));
    const f = new Fleet(fs.realpathSync(dir), opts.claudeBin ?? FAKE_CLAUDE);
    const chosen = opts.chosen === undefined ? 'lysica' : opts.chosen;
    if (chosen !== null) {
      fs.mkdirSync(path.join(f.dir, 'hub'), { recursive: true });
      fs.writeFileSync(path.join(f.dir, 'hub', 'persona.json'), JSON.stringify({ chosen }));
    }
    f.hubEnv = opts.hubEnv ?? {};
    f.keeper = opts.keeper ?? null;
    // Whoever asked gets no Fleet to stop when it does not start: it ends what it had started itself, and says what that said last, for the logs go with its folder.
    try {
      f.port = await freePort();
      await f.startHub();
      for (const n of opts.nodes) await f.startNode(n, opts.nodeEnv);
      await f.waitFor((s) => opts.nodes.every((n) => s.nodes.some((x) => x.name === n && x.online)), HANG_MS, 'nodes online');
    } catch (e) {
      const said = f.logTails();
      await f.stop();
      throw new Error(`${(e as Error).message}\n${said}`, { cause: e });
    }
    return f;
  }

  async startHub(): Promise<void> {
    const log = path.join(this.dir, 'hub.log');
    this.hub = spawn(process.execPath, this.bin('hub'), {
      cwd: FLEET_ROOT,
      // A real GEMINI_API_KEY in the shell never reaches a test hub: a spec that needs Gemini hands in a fake one.
      env: { ...withoutGemini(process.env), FLEET_HUB_PORT: String(this.port), FLEET_HUB_DATA: path.join(this.dir, 'hub'), FLEET_API_TOKEN: this.apiToken, FLEET_OWNER_TOKEN: this.ownerToken, FLEET_NODE_TOKEN: this.nodeToken, FLEET_HUMAN_ACTIVE_MS: String(HUMAN_ACTIVE_MS),
        // Lysica is kept awake on a real hub (ADR-008); a spec about her turns the keeper on, every other spec counts
        // only the sessions it starts.
        // The vault's key goes in a file in the temp hub data dir: a test never touches the OS keychain (ADR-010).
        FLEET_LYSICA_KEEP: 'off', FLEET_MEMORY_EMBED: 'off', FLEET_VAULT_KEY: 'file', ...this.keeperEnv(), ...this.hubEnv },
      stdio: ['ignore', fs.openSync(log, 'a'), fs.openSync(log, 'a')],
    });
    for (const end = Date.now() + HANG_MS; Date.now() < end;) {
      try { const r = await fetch(`${this.url}/api/me`); if (r.status === 401) return; } catch { /* not yet */ }
      await sleep(100);
    }
    throw new Error(`hub did not start: ${fs.readFileSync(log, 'utf8')}`);
  }

  async stopHub(signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
    await stopProc(this.hub, signal);
    this.hub = null;
  }

  private nodeEnv(name: string, extraEnv: Record<string, string>, token: string): { env: Record<string, string>; dataDir: string; root: string } {
    const existing = this.nodes.get(name);
    const dataDir = existing?.dataDir ?? path.join(this.dir, `node-${name}`);
    const root = existing?.root ?? path.join(this.dir, `root-${name}`);
    const env: Record<string, string> = {
      ...withoutGemini(process.env),
      FLEET_HUB_URL: `ws://127.0.0.1:${this.port}`, FLEET_NODE_TOKEN: token, FLEET_NODE_NAME: name, FLEET_NODE_DATA: dataDir,
      FLEET_ROOTS: root, FLEET_CLAUDE_BIN: this.claudeBin, FAKE_CLAUDE_DELAY_MS: '300',
      // Fleet reads no account by itself (ADR-047) but in the spec about it: elsewhere it would undo the figures a test sets.
      FLEET_USAGE_CHECK_MS: '0', ...sessionBrowser(), ...this.keeperEnv(), ...(existing?.env ?? {}), ...extraEnv,
    };
    // Fake mode: the nodes get a home of their own, so nothing a test does can reach the owner's real ~/.claude
    // (a `~` in an adopted config dir resolves inside the temp dir). The live suite keeps the real home: it adopts
    // the real login on purpose, and Claude Code keys that login on the real ~/.claude.
    if (this.claudeBin === FAKE_CLAUDE) {
      env.HOME = path.join(this.dir, 'home');
      fs.mkdirSync(env.HOME, { recursive: true });
    }
    return { env, dataDir, root };
  }

  async startNode(name: string, extraEnv: Record<string, string> = {}, token = this.nodeToken): Promise<NodeHandle> {
    const existing = this.nodes.get(name);
    const { env, dataDir, root } = this.nodeEnv(name, extraEnv, token);
    fs.mkdirSync(path.join(root, 'proj'), { recursive: true });
    const log = path.join(this.dir, `node-${name}.log`);
    const proc = spawn(process.execPath, this.bin('node'), { cwd: FLEET_ROOT, env, stdio: ['ignore', fs.openSync(log, 'a'), fs.openSync(log, 'a')] });
    const h: NodeHandle = { name, proc, dataDir, root, log, env: { ...(existing?.env ?? {}), ...extraEnv } };
    this.nodes.set(name, h);
    return h;
  }

  /** Starts a second daemon with exactly the same configuration (same data dir) and returns how it ended. */
  async duplicateNode(name: string, timeoutMs = HANG_MS): Promise<{ code: number | null; output: string }> {
    const { env } = this.nodeEnv(name, {}, this.nodeToken);
    const p = spawn(process.execPath, ['packages/node/bin/fleet-node.mjs'], { cwd: FLEET_ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    p.stdout!.on('data', (d) => (output += d));
    p.stderr!.on('data', (d) => (output += d));
    const code = await new Promise<number | null>((resolve) => {
      const t = setTimeout(() => { p.kill('SIGKILL'); resolve(null); }, timeoutMs);
      p.once('exit', (c) => { clearTimeout(t); resolve(c); });
    });
    return { code, output };
  }

  /** Processes still running whose command line mentions this fleet's temp dir (claude children, daemons). */
  leftovers(): string[] {
    const out = execFileSync('ps', ['-A', '-ww', '-o', 'pid=,command=']).toString();
    return out.split('\n').filter((l) => l.includes(this.dir) && !l.includes('ps -A'));
  }

  /**
   * Ends the node's process and, with the hub up, waits until the hub counts no node of that name online: until it has seen
   * the link close its state still says online, and a test that starts the node again and waits for "online" would read
   * the old link's word and then find the node offline.
   */
  async stopNode(name: string, signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
    await this.endNode(name, signal);
    // A hub that ended by itself is asked nothing: the error to read is the one that ended it.
    if (this.hub && this.hub.exitCode === null && this.hub.signalCode === null) await this.gone(name);
  }

  /**
   * Ends the node's process and nothing more: for a test that checks, from the kill, what follows it (how soon the hub sees
   * the node go, what is left of its sessions), and for the end of a spec. It never throws, so the end of a spec leaves no other part running.
   */
  async endNode(name: string, signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
    const h = this.nodes.get(name);
    if (!h) return;
    await stopProc(h.proc, signal);
    h.proc = null;
  }

  async stop(): Promise<void> {
    for (const n of this.nodes.keys()) await this.endNode(n, 'SIGTERM');
    await this.stopHub();
    if (!process.env.FLEET_E2E_KEEP) fs.rmSync(this.dir, { recursive: true, force: true });
  }

  /**
   * The last `lines` of the hub's log (fleet-keeper's and its hubs', when it runs them) and of each node's, for a test
   * that failed: local CI keeps only what a run printed, and this dir goes with its container.
   */
  logTails(lines = 60): string {
    const tail = (f: string) => { try { return fs.readFileSync(f, 'utf8').split('\n').slice(-lines - 1).join('\n'); } catch (e) { return `(${(e as Error).message})`; } };
    const hubLog = path.join(this.dir, 'hub.log');
    // Stack traces of the hubs can push the keeper's few lines out of the tail: those come whole as well.
    let keeper = '';
    try { keeper = fs.readFileSync(hubLog, 'utf8').split('\n').filter((l) => l.startsWith('[fleet-keeper]')).slice(-200).join('\n'); } catch { /* no keeper log */ }
    return [...(keeper ? [`----- fleet-keeper's lines in the hub log -----\n${keeper}`] : []), ...[['hub', hubLog], ...[...this.nodes.values()].map((n) => [`node ${n.name}`, n.log])]
      .map(([name, f]) => `----- the last ${lines} lines of the ${name} log -----\n${tail(f)}`)].join('\n');
  }

  // ---------------------------------------------------------------- API helpers (owner token by default; the API token acts as the supervisor)
  async api<T = unknown>(method: string, p: string, body?: unknown, actor: 'human' | 'supervisor' = 'human'): Promise<{ status: number; data: T }> {
    const res = await fetch(`${this.url}${p}`, {
      method,
      headers: { authorization: `Bearer ${actor === 'human' ? this.ownerToken : this.apiToken}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: (await res.json().catch(() => ({}))) as T };
  }

  async ok<T = unknown>(method: string, p: string, body?: unknown): Promise<T> {
    const r = await this.api<T>(method, p, body);
    if (r.status >= 300) throw new Error(`${method} ${p} -> ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }

  state(): Promise<FleetState> { return this.ok<FleetState>('GET', '/api/fleet'); }

  async waitFor(pred: (s: FleetState) => boolean, timeoutMs = HANG_MS, what = 'condition'): Promise<FleetState> {
    const t0 = Date.now();
    let last: FleetState | null = null;
    while (Date.now() - t0 < timeoutMs) {
      try { last = await this.state(); if (pred(last)) return last; } catch { /* hub restarting */ }
      await sleep(150);
    }
    throw new Error(`timed out waiting for ${what}; last state: ${JSON.stringify({ nodes: last?.nodes.map((n) => [n.name, n.online]), accounts: last?.accounts.map((a) => [a.name, a.status]), sessions: last?.sessions.map((s) => [s.name, s.state, s.gate]) })}`);
  }

  /**
   * What the owner must see at once, not some time: fails where `what` does not come within `looks` (100 ms each on a quiet computer). Between two
   * looks the hub answers a question, asked from `page` where the page has to show it: each of them had its turn, so a busy computer
   * takes longer over a look and is no reason to miss one. What it does not see there: a delay as long as those looks then take.
   */
  async soon(what: () => Promise<boolean>, said: string, looks: number, page?: Page): Promise<void> {
    for (let n = 0; !await what(); n++) {
      if (n === looks) throw new Error(`not within ${looks} looks: ${said}`);
      await sleep(100);
      if (page) await page.evaluate(() => fetch('/api/me').then((r) => r.text()));
      else await this.ok('GET', '/api/me');
    }
  }
  /** The hub counts a computer out as its link closes: a hub that misses the close says so only once no heartbeat is answered, 15 to 30 s later. */
  gone(name: string): Promise<void> {
    return this.soon(async () => !(await this.state()).nodes.some((n) => n.name === name && n.online), `the hub counts ${name} offline`, 100);
  }

  /** Waits until `words` stand on a session's screen, as its computer has it. */
  async shows(sessionId: string, words: string): Promise<void> {
    let text = '';
    for (const end = Date.now() + HANG_MS; Date.now() < end; await sleep(100)) {
      text = (await this.ok<{ text: string }>('GET', `/api/sessions/${sessionId}/screen`)).text;
      if (text.includes(words)) return;
    }
    throw new Error(`timed out waiting for «${words}» on the screen:\n${text}`);
  }

  /** Types a line into a session and presses Enter once it stands there: read together with the words, an Enter is one of them. */
  async typeLine(sessionId: string, line: string): Promise<void> {
    await this.ok('POST', `/api/sessions/${sessionId}/keys`, { data: line });
    await this.shows(sessionId, line);
    await this.ok('POST', `/api/sessions/${sessionId}/keys`, { keys: ['enter'] });
  }

  async nodeId(name: string): Promise<string> { return (await this.state()).nodes.find((n) => n.name === name)!.id; }
  async account(name: string): Promise<AccountInfo> { return (await this.state()).accounts.find((a) => a.name === name)!; }
  async session(name: string): Promise<SessionInfo> { return (await this.state()).sessions.find((s) => s.name === name)!; }

  /** Fast path: create an account and complete the (fake) OAuth login through its login session's terminal. */
  async loggedInAccount(node: string, name: string): Promise<AccountInfo> {
    const a = await this.ok<AccountInfo>('POST', '/api/accounts', { nodeId: await this.nodeId(node), name });
    const ls = await this.ok<SessionInfo>('POST', `/api/accounts/${a.id}/login`);
    const enter = () => this.ok('POST', `/api/sessions/${ls.id}/keys`, { keys: ['enter'] });
    await this.waitFor((s) => s.sessions.some((x) => x.id === ls.id && x.gate === 'onboarding'), HANG_MS, 'onboarding gate');
    await enter();
    await this.waitFor((s) => s.sessions.some((x) => x.id === ls.id && x.gate === 'login'), HANG_MS, 'login gate');
    await enter();
    await this.shows(ls.id, 'Paste code here');
    await this.typeLine(ls.id, `CODE-${name}`);
    await this.shows(ls.id, 'Login successful');
    await enter();
    await this.waitFor((s) => s.accounts.some((x) => x.id === a.id && x.status === 'ready'), HANG_MS, `account ${name} ready`);
    return this.account(name);
  }

  /** fake-claude reads usage from <configDir>/.fake-usage.json (tests set depletion this way, and a plan that has ended or is unpaid: `refused`). */
  setFakeUsage(a: AccountInfo, usage: { weekPct: number; sessionPct: number; refused?: true; tall?: boolean; limitedUntil?: string }): void {
    fs.writeFileSync(path.join(a.configDir, '.fake-usage.json'), JSON.stringify(usage));
  }

  root(node: string): string { return this.nodes.get(node)!.root; }

  /** Spawn a worker via the API and accept the folder-trust gate; returns the idle session. */
  async readyWorker(node: string, name: string, extra: Record<string, unknown> = {}): Promise<SessionInfo> {
    const cwd = path.join(this.root(node), name);
    fs.mkdirSync(cwd, { recursive: true });
    const s = await this.ok<SessionInfo>('POST', '/api/sessions', { nodeId: await this.nodeId(node), cwd, name, ...extra });
    await this.waitFor((st) => st.sessions.some((x) => x.id === s.id && (x.gate === 'trust' || x.state === 'idle')), HANG_MS, `${name} trust gate`);
    if ((await this.session(name)).gate === 'trust') await this.ok('POST', `/api/sessions/${s.id}/keys`, { keys: ['down', 'enter'] });
    await this.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'idle'), HANG_MS, `${name} idle`);
    return this.session(name);
  }

  /** Lysica files a task whose worker writes `file` where its words are `create file <file>`, in a folder of its own on that computer, and it ends as Fleet's check of that file says. Returns its number. */
  async taskOfHers(node: string, folder: string, objective: string, file: string): Promise<number> {
    const cwd = path.join(this.root(node), folder);
    fs.mkdirSync(cwd, { recursive: true });
    const { data, status } = await this.api<{ task: { id: number } }>('POST', '/api/tasks', { objective, output: file, nodeId: await this.nodeId(node), cwd, done: { kind: 'file', path: file }, maxAttempts: 1 }, 'supervisor');
    if (status !== 200) throw new Error(`task ${folder}: ${status}`);
    const id = data.task.id, worker = async (is: (s: SessionInfo) => boolean, what: string) => (await this.waitFor((st) => st.sessions.some((s) => s.name === `task-${id}` && is(s)), HANG_MS, what)).sessions.find((s) => s.name === `task-${id}`)!;
    // With the page's buttons: keys in its terminal would be the owner writing there.
    const s = await worker((x) => x.gate === 'trust', `task ${id}'s worker at its gate`);
    await this.ok('POST', `/api/sessions/${s.id}/trust`);
    if (objective === `create file ${file}`) { await worker((x) => Boolean(x.pendingPermission), 'the worker asks to write'); await this.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 1 }); }
    await this.soon(async () => (await this.ok<{ finishedAt: string | null }>('GET', `/api/tasks/${id}`)).finishedAt !== null, `task ${id} ends`, 300);
    return id;
  }

  /** The notes of Fleet's with this opening that a session took, the oldest first: which event of its log each is, and its words. */
  async notesTaken(sessionId: string, begins: string): Promise<Array<{ id: number; at: string; prompt: string }>> {
    const { events } = await this.ok<{ events: FleetEvent[] }>('GET', `/api/sessions/${sessionId}/events?limit=500`);
    return events.filter((e) => e.kind === 'hook.UserPromptSubmit' && String(e.data.prompt).startsWith(begins)).map((e) => ({ id: e.id, at: e.at, prompt: String(e.data.prompt) })).sort((a, b) => a.id - b.id);
  }

  /** Wakes Lysica and lets her into her folder; returns her idle session. */
  async readyLysica(): Promise<SessionInfo> {
    const { id } = await this.ok<SessionInfo>('POST', '/api/lysica', {});
    const until = (is: (s: SessionInfo) => boolean, what: string) => this.waitFor((st) => st.sessions.some((s) => s.id === id && is(s)), HANG_MS, what);
    await until((s) => s.gate === 'trust' || s.state === 'idle', 'Lysica at her gate');
    if ((await this.session('Lysica')).gate === 'trust') await this.ok('POST', `/api/sessions/${id}/trust`);
    await until((s) => s.state === 'idle', 'Lysica ready');
    return this.session('Lysica');
  }
}

async function stopProc(p: ChildProcess | null, signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
  if (!p || p.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    // A keeper waits for what it runs (a node takes up to 20 s to stop its sessions).
    const t = setTimeout(() => { p.kill('SIGKILL'); resolve(); }, HANG_MS);
    p.once('exit', () => { clearTimeout(t); resolve(); });
    p.kill(signal);
  });
}

/** True while a process with this pid exists. */
export function alive(pid: number | null | undefined): boolean {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}
