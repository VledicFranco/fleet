// The Fleet every journey is walked on, made anew each time: an ordinary day with two computers, three accounts, every
// stand-in connected and Lysica driving the workers, as the owner lets her. What a journey needs besides, it does through here: a script
// plays Lysica with the API token, and the world with the harness.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AccountInfo, NodeResources, SessionInfo, TaskInfo } from '@fleet/protocol';
import { everyProvider, FakeProviders, world, type Seed } from '@fleet/fake-providers';
import { Fleet } from '../harness.ts';
import { TestRepo } from '../repo.ts';
import { Day, DAY } from './day.ts';

/** What the owner writes to her in journey 3, and what she answers: how long the real one's answers are is V-12's and V-16's. */
export const ORDER = 'Write down what the garden needs before the frost';
const ANSWERS = {
  [ORDER]: 'It has started on the laptop. I will tell you when it is done.',
  '(note 1 on tasks)': 'The receipt for the washing machine is nowhere. I will ask the shop for it.',
};
/** On the laptop a turn takes longer than any journey: what is given to it stays at work. */
const LONG_MS = 3_600_000;

let made = 0;
/** One temp folder's name is as wide as the next one's, in which letters whatever: some screens show it, and a line must not break elsewhere for it. */
function folder(): string {
  const dir = path.join(os.tmpdir(), `fleet-e2e-${String(process.pid % 10_000).padStart(4, '0')}${String(++made % 100).padStart(2, '0')}`);
  return fs.existsSync(dir) ? folder() : dir;
}

/** `updates`: under fleet-keeper, which takes releases from a throwaway copy of this checkout. */
export interface Needs { updates?: boolean }

/** A test gets its stages from staged.ts, which strikes them. */
export class Stage {
  readonly day = new Day();
  fleet!: Fleet;
  private standIns?: FakeProviders;
  private repo?: TestRepo;
  private started?: Promise<void>;

  async set({ updates = false }: Needs = {}): Promise<this> {
    await (this.started = this.starts(updates));
    const { fleet } = this;
    await fleet.waitFor((s) => s.nodes.filter((n) => n.online).length === 2, 60_000, 'the laptop online');
    for (const [node, account] of [['desk', 'first'], ['desk', 'second'], ['laptop', 'third']]) await fleet.loggedInAccount(node, account);
    await fleet.readyWorker('desk', 'shop');
    await fleet.readyWorker('laptop', 'photos');
    await fleet.readyLysica();
    await fleet.ok('POST', '/api/lysica/drive', { drive: true });
    await this.connect();
    return this;
  }

  /** Starts every process of the stage; none is started later, so whoever waits for this can end them all. */
  private async starts(updates: boolean): Promise<void> {
    const { env } = this.day;
    if (updates) this.repo = TestRepo.snapshot();
    // Nothing new comes in while a journey is walked: how far it is by then would be the computer's doing.
    this.standIns = await FakeProviders.start(everyProvider(world(() => DAY, { news: false })));
    this.fleet = await Fleet.start({
      dir: folder(), nodes: ['desk'], hubEnv: { ...env, FLEET_PLUGIN_UPSTREAM: this.standIns.url }, nodeEnv: { ...env, FAKE_CLAUDE_ANSWERS: JSON.stringify(ANSWERS) },
      ...(this.repo ? { keeper: { repo: this.repo.dir, watchMs: 2000, releaseBranch: 'main' } } : {}),
    });
    await this.fleet.startNode('laptop', { ...env, FAKE_CLAUDE_DELAY_MS: String(LONG_MS) });
  }

  /** Ends all of it, also while it is still being set: what is set then fails, as its hub is gone. */
  async strike(): Promise<void> {
    await this.started?.catch(() => {}); // a Fleet that did not start has ended what it had started (harness.ts)
    try { await this.fleet?.stop(); } finally { await this.standIns?.close(); this.repo?.remove(); }
  }

  /** Every stand-in, as `env up --seed` connects them (tools/k8s/in-pod.mjs). */
  private async connect(): Promise<void> {
    const { seeds } = await (await fetch(this.standIns!.url)).json() as { seeds: Seed[] };
    for (const { plugin, title, values, code } of seeds) {
      const { id } = await this.fleet.ok<{ id: string }>('POST', '/api/plugins/connections', { plugin, title, values });
      if (!code) continue;
      const { url } = await this.fleet.ok<{ url: string }>('POST', `/api/plugins/connections/${id}/login`, { page: this.fleet.url });
      await this.fleet.ok('POST', '/api/plugins/login', { state: new URL(url).searchParams.get('state'), code });
    }
    await this.until('every stand-in read', async () => (await this.fleet.ok<{ plugins: { instances: { health: string }[] }[] }>('GET', '/api/plugins')).plugins.every((p) => p.instances.every((i) => i.health === 'ok')));
  }

  /** Lysica's own act: with the API token, whoever that is. */
  async hers<T>(method: string, route: string, body?: unknown): Promise<T> {
    const { status, data } = await this.fleet.api<T>(method, route, body, 'supervisor');
    if (status >= 300) throw new Error(`${method} ${route} as Lysica: ${status} ${JSON.stringify(data)}`);
    return data;
  }

  async until(what: string, is: () => Promise<boolean>, ms = 60_000): Promise<void> {
    for (const end = Date.now() + ms; !await is(); await new Promise((r) => setTimeout(r, 200))) if (Date.now() > end) throw new Error(`timed out waiting for ${what}\n${this.fleet.logTails()}`);
  }

  /** A folder in which a session worked before, so that nobody is asked whether to trust it (A-23). */
  async knownFolder(node: string, name: string): Promise<string> {
    const { id } = await this.fleet.readyWorker(node, name);
    await this.fleet.ok('DELETE', `/api/sessions/${id}`);
    await this.fleet.waitFor((s) => s.sessions.every((x) => x.id !== id || x.state === 'exited'), 60_000, `${name} to end`);
    return path.join(this.fleet.root(node), name);
  }

  /** She gives a job to a worker. It is done when `makes` is there, which no worker of this stage writes. */
  async job(node: string, cwd: string, objective: string, makes: string): Promise<TaskInfo> {
    const { task } = await this.hers<{ task: TaskInfo }>('POST', '/api/tasks', { objective, output: makes, nodeId: await this.fleet.nodeId(node), cwd, done: { kind: 'file', path: makes }, maxAttempts: 1 });
    return task;
  }
  task(id: number): Promise<TaskInfo> { return this.fleet.ok('GET', `/api/tasks/${id}`); }
  /**
   * A job of hers that ends without its result, and what she says of that, half a minute later (ADR-041): a walk before then would have fewer words than one after it.
   * `seen`: the owner had that in sight then.
   */
  async endedJob({ seen = false } = {}): Promise<void> {
    const { id } = await this.job('desk', await this.knownFolder('desk', 'papers'), 'Find the receipt for the washing machine', 'receipt.pdf');
    await this.until('the job to end unsolved', async () => (await this.task(id)).status === 'residual');
    await this.fleet.waitFor((st) => st.sessions.every((x) => x.name !== `task-${id}` || x.state === 'exited'), 60_000, 'its worker to stop');
    const words = async () => (await this.fleet.ok<{ endedWork: { id: number }[] }>('GET', '/api/lysica')).endedWork.at(-1)?.id;
    await this.until('what she says of it', async () => !!await words(), 180_000);
    if (seen) await this.fleet.ok('PUT', '/api/state/lysica.seen', { value: await words() });
  }

  prompt(to: SessionInfo, text: string): Promise<unknown> { return this.fleet.ok('POST', `/api/sessions/${to.id}/prompt`, { text }); }
  spent(account: AccountInfo): void { this.fleet.setFakeUsage(account, { weekPct: 100, sessionPct: 40 }); }

  /** An update whose hub does not come up: fleet-keeper leaves the one that runs. Building it copies about 1 GB, which a busy disk takes minutes for. */
  async failedUpdate(): Promise<void> {
    this.repo!.commit('main', 'packages/hub/src/main.ts', (t) => `throw new Error('this hub is broken on purpose');\n${t}`, 'Trips are listed by the day they start');
    await this.fleet.ok('POST', '/api/release', { ref: 'main' });
    await this.until('the update to fail', async () => (await this.fleet.state()).events.some((e) => e.kind === 'release.failed'), 300_000);
  }

  /** What each session takes is measured: a card and a list say it from then on. That takes two readings, on a busy computer up to 100 s apart (node/resources). */
  async measured(): Promise<void> {
    await this.until('every session measured', async () => {
      const [{ sessions, nodes }, { nodes: read }] = [await this.fleet.state(), await this.fleet.ok<{ nodes: NodeResources[] }>('GET', '/api/resources')];
      const known = new Set(read.flatMap((n) => n.sessions.filter((s) => s.cpuPct !== null).map((s) => s.sessionId)));
      return sessions.every((s) => s.state === 'exited' || !nodes.find((n) => n.id === s.nodeId)?.online || known.has(s.id));
    }, 240_000);
  }
}
