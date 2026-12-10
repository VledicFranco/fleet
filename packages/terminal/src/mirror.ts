// Server-side screen model: every PTY chunk is numbered (seq), kept in a bounded ring, and fed to a
// headless xterm so we can serve exact snapshots (late-join) and plain-text screen reads (supervisor).
import { createRequire } from 'node:module';
import type { Terminal as HeadlessTerminal } from '@xterm/headless';
import type { SerializeAddon as SerializeAddonT } from '@xterm/addon-serialize';

const require = createRequire(import.meta.url);
const { Terminal } = require('@xterm/headless') as typeof import('@xterm/headless');
const { SerializeAddon } = require('@xterm/addon-serialize') as typeof import('@xterm/addon-serialize');

export interface Snapshot { seq: number; cols: number; rows: number; data: string }
export interface Chunk { seq: number; data: string }

export class TerminalMirror {
  private readonly term: HeadlessTerminal;
  private readonly ser: SerializeAddonT;
  private ring: Chunk[] = [];
  private ringBytes = 0;
  private readonly listeners = new Set<(c: Chunk) => void>();
  /** seq of the last chunk received. */
  seq = 0;
  /** seq of the last chunk the headless terminal has finished parsing. */
  parsedSeq = 0;

  constructor(cols: number, rows: number, private readonly opts: { scrollback?: number; maxRingBytes?: number } = {}) {
    this.term = new Terminal({ cols, rows, scrollback: opts.scrollback ?? 5000, allowProposedApi: true });
    this.ser = new SerializeAddon();
    this.term.loadAddon(this.ser as never);
  }

  get cols(): number { return this.term.cols; }
  get rows(): number { return this.term.rows; }

  write(data: string): Chunk {
    const seq = ++this.seq;
    const chunk = { seq, data };
    this.ring.push(chunk);
    this.ringBytes += data.length;
    const max = this.opts.maxRingBytes ?? 1_000_000;
    while (this.ringBytes > max && this.ring.length > 1) this.ringBytes -= this.ring.shift()!.data.length;
    this.term.write(data, () => { this.parsedSeq = seq; });
    for (const l of this.listeners) l(chunk);
    return chunk;
  }

  onChunk(fn: (c: Chunk) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  resize(cols: number, rows: number): void {
    if (cols !== this.term.cols || rows !== this.term.rows) this.term.resize(cols, rows);
  }

  /** Waits until everything received so far is parsed, then serializes (incl. alternate screen). */
  flush(): Promise<void> {
    return new Promise((r) => this.term.write('', () => r()));
  }

  async snapshot(): Promise<Snapshot> {
    await this.flush();
    return { seq: this.parsedSeq, cols: this.term.cols, rows: this.term.rows, data: this.ser.serialize({ scrollback: 1000 }) };
  }

  /** Chunks after `seq` still in the ring (null if the ring no longer reaches back that far). */
  since(seq: number): Chunk[] | null {
    if (this.ring.length && this.ring[0].seq > seq + 1) return null;
    return this.ring.filter((c) => c.seq > seq);
  }

  /** Visible screen as plain text (what a human sees). Synchronous; call flush() first for exactness. */
  screenText(opts: { scrollback?: boolean } = {}): string {
    const buf = this.term.buffer.active;
    const start = opts.scrollback ? 0 : buf.baseY;
    const lines: string[] = [];
    for (let i = start; i < buf.baseY + this.term.rows; i++) lines.push(buf.getLine(i)?.translateToString(true) ?? '');
    return lines.join('\n').replace(/\s+$/, '');
  }

  /** Last `n` non-empty lines of the visible screen (grid thumbnail). */
  preview(n = 12): string {
    const lines = this.screenText().split('\n').filter((l) => l.trim().length > 0);
    return lines.slice(-n).join('\n');
  }

  dispose(): void {
    this.listeners.clear();
    this.term.dispose();
  }
}
