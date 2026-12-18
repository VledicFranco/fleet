// The hub's side of the local embedder: an `Embedder` (memory's port, matched by shape) that starts the embedding
// child on the first request, sends it one batch at a time over IPC, and stops it after `idleMs` without work so the
// model's ~0.6 GB goes back to the computer. A child that dies fails what it owed and is started again on the next
// request, except one that could not load the model, which is not tried again for `retryMs`; the hub's indexer backs
// the rows off and its search falls back to words in the meantime. The child gets only the environment it needs (an
// allowlist): it runs third-party ML code with network access, and the hub's tokens and keys are not its business (P-3).
import { fork, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LOCAL_MODEL, type EmbedTask, type FromWorker, type ToWorker } from './model.ts';

export interface LocalEmbedderOptions {
  /** Where the model is downloaded once and kept (the hub: `<hub data>/models`). */
  cacheDir: string;
  /** Vector size: one of the model's Matryoshka cuts. Default 256. */
  dims?: number;
  /** Stop the child after this long without a request. Default 5 minutes. */
  idleMs?: number;
  /** How long a request may wait while the model loads or downloads the first time. Default 15 minutes. */
  firstLoadMs?: number;
  /** How long a request may take once the model is loaded. Default 60 seconds. */
  requestMs?: number;
  /** After the model failed to load, wait this long before starting the child again. Default 10 minutes. */
  retryMs?: number;
  /** The child's script (tests hand in a stand-in). */
  workerPath?: string;
  log?: (line: string) => void;
}

export interface LocalEmbedder {
  readonly model: string;
  readonly dims: number;
  readonly floor: number;
  embed(texts: string[], task: EmbedTask, titles?: readonly (string | null)[]): Promise<Float32Array[]>;
  /** Whether the child is running now (for stats and tests). */
  running(): boolean;
  /** Stops the child; a later request starts it again. */
  close(): void;
}

const DEFAULT_WORKER = fileURLToPath(new URL('./worker.ts', import.meta.url));

export function localEmbedder(o: LocalEmbedderOptions): LocalEmbedder {
  const dims = o.dims ?? 256;
  if (!LOCAL_MODEL.cuts.includes(dims)) throw new Error(`the local model gives ${LOCAL_MODEL.cuts.join(', ')} dimensions, not ${dims}`);
  const idleMs = o.idleMs ?? 5 * 60_000;
  const log = o.log ?? (() => {});
  const retryMs = o.retryMs ?? 10 * 60_000;
  let child: ChildProcess | null = null;
  let ready = false;
  let failedAt = 0;
  let nextId = 1;
  let idle: NodeJS.Timeout | null = null;
  const owed = new Map<number, { resolve: (v: Float32Array[]) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();

  const failAll = (why: string) => {
    for (const [id, p] of owed) { clearTimeout(p.timer); p.reject(new Error(why)); owed.delete(id); }
  };
  const armIdle = () => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => { if (!owed.size) stop('idle'); else armIdle(); }, idleMs);
    idle.unref();
  };
  const stop = (why: string) => {
    if (idle) { clearTimeout(idle); idle = null; }
    if (child && !ready && why !== 'closed') failedAt = Date.now(); // it died before the model was ready
    const c = child;
    child = null;
    ready = false;
    if (c) {
      log(`memory: the local embedder stopped (${why})`);
      // Its listeners stay, and ignore it now: Node reads several messages at once and throws, uncaught, on one that
      // finds no `message` listener after the disconnect; an `error` event with no listener would throw too.
      if (c.connected) c.disconnect(); // the child exits on disconnect
      c.kill();
    }
    failAll(`the local embedder stopped (${why})`);
  };
  const start = (): ChildProcess => {
    const c = fork(o.workerPath ?? DEFAULT_WORKER, [], {
      // The hub runs under tsx; the child needs the same loader to read TypeScript.
      execArgv: process.execArgv,
      env: childEnv(process.env, o.cacheDir),
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    c.stderr?.on('data', (b: Buffer) => log(`memory: embedder: ${b.toString().trim().slice(0, 300)}`));
    c.on('message', (m: FromWorker) => {
      if (child !== c) return; // a stopped child's late message
      if (m.t === 'ready') { ready = true; log(`memory: the local embedder is ready (${LOCAL_MODEL.name}@${dims})`); return; }
      if (m.t === 'error' && m.id === null) { stop(m.message); return; }
      if (m.id === null) return;
      const p = owed.get(m.id);
      if (!p) return;
      owed.delete(m.id);
      clearTimeout(p.timer);
      if (m.t === 'error') p.reject(new Error(m.message));
      else p.resolve(m.vectors.map((v) => Float32Array.from(v)));
    });
    c.on('exit', (code) => { if (child === c) stop(`exited with ${code}`); });
    c.on('error', (e) => { if (child === c) stop(e.message); });
    log('memory: starting the local embedder');
    return c;
  };

  return {
    model: LOCAL_MODEL.name,
    dims,
    floor: LOCAL_MODEL.floor,
    running: () => child !== null,
    close: () => stop('closed'),
    embed(texts, task, titles) {
      if (!texts.length) return Promise.resolve([]);
      // A model that could not load (offline, the download failed) is not tried again for a while: each try is a heavy process.
      if (!child && failedAt && Date.now() - failedAt < retryMs) return Promise.reject(new Error('the local embedder could not load; it tries again later'));
      child ??= start();
      const c = child;
      armIdle();
      return new Promise<Float32Array[]>((resolve, reject) => {
        const id = nextId++;
        const wait = ready ? (o.requestMs ?? 60_000) : (o.firstLoadMs ?? 15 * 60_000);
        const timer = setTimeout(() => { owed.delete(id); reject(new Error(`the local embedder took longer than ${wait} ms`)); }, wait);
        owed.set(id, { resolve, reject, timer });
        const m: ToWorker = { t: 'embed', id, texts, task, dims, titles };
        c.send(m, (e) => { if (e && owed.delete(id)) { clearTimeout(timer); reject(e); } });
      });
    },
  };
}

/** What the embedding child may see of the hub's environment: the OS basics, proxies, Hugging Face's own settings. */
const CHILD_ENV = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|LANG|LC_[A-Z]+|TZ|HTTPS?_PROXY|NO_PROXY|NODE_EXTRA_CA_CERTS|HF_[A-Z_]+)$/i;

export function childEnv(env: NodeJS.ProcessEnv, cacheDir: string): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && CHILD_ENV.test(k) && !/TOKEN|KEY|SECRET/i.test(k)) out[k] = v;
  return { ...out, FLEET_EMBED_CACHE: cacheDir };
}
