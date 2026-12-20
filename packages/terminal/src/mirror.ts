// Server-side screen model: every PTY chunk is numbered (seq), kept in a bounded ring, and fed to a
// headless xterm so we can serve exact snapshots (late-join), plain-text screen reads (supervisor) and the screen as
// drawn, cell by cell with the cursor (what a program shows in grey, or where its cursor stands).
import { createRequire } from 'node:module';
import type { Terminal as HeadlessTerminal } from '@xterm/headless';
import type { SerializeAddon as SerializeAddonT } from '@xterm/addon-serialize';

const require = createRequire(import.meta.url);
const { Terminal } = require('@xterm/headless') as typeof import('@xterm/headless');
const { SerializeAddon } = require('@xterm/addon-serialize') as typeof import('@xterm/addon-serialize');

export interface Snapshot { seq: number; cols: number; rows: number; data: string }
export interface Chunk { seq: number; data: string }
/**
 * One cell as drawn: its character ('' where nothing was written, or the right half of a wide one), whether it is dim or inverse, and
 * its foreground colour as the program set it: '' for the terminal's own, `p<n>` for one of the 256 of its palette, `#rrggbb` for a
 * colour of 24 bits (inverse does not swap it).
 */
export interface DrawnCell { ch: string; dim: boolean; inverse: boolean; fg: string }
/**
 * The visible screen cell by cell, and the terminal's cursor: where it stands and whether the program shows it (where it hides it, a
 * Windows console does not pass on where it moves it). `drawing`: the program is in the middle of a frame (synchronized output).
 */
export interface DrawnScreen { rows: DrawnCell[][]; cursor: { row: number; col: number; visible: boolean }; drawing: boolean }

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
  /** Whether the program shows the cursor (DECTCEM), which xterm keeps to itself. */
  private cursorShown = true;

  constructor(cols: number, rows: number, private readonly opts: { scrollback?: number; maxRingBytes?: number } = {}) {
    this.term = new Terminal({ cols, rows, scrollback: opts.scrollback ?? 5000, allowProposedApi: true });
    this.ser = new SerializeAddon();
    this.term.loadAddon(this.ser as never);
    // Watched, not handled: each returns false, and xterm does what it always does with the sequence.
    const shown = (on: boolean) => (p: (number | number[])[]) => { if (p.includes(25)) this.cursorShown = on; return false; };
    this.term.parser.registerCsiHandler({ prefix: '?', final: 'h' }, shown(true));
    this.term.parser.registerCsiHandler({ prefix: '?', final: 'l' }, shown(false));
    this.term.parser.registerCsiHandler({ intermediates: '!', final: 'p' }, () => { this.cursorShown = true; return false; }); // soft reset
    this.term.parser.registerEscHandler({ final: 'c' }, () => { this.cursorShown = true; return false; }); // full reset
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

  /** The visible screen as drawn, cell by cell, with the cursor. Synchronous; call flush() first for exactness. */
  drawn(): DrawnScreen {
    const buf = this.term.buffer.active, cell = buf.getNullCell(), rows: DrawnCell[][] = [];
    const fg = (c: typeof cell): string =>
      c.isFgRGB() ? `#${c.getFgColor().toString(16).padStart(6, '0')}` : c.isFgPalette() ? `p${c.getFgColor()}` : '';
    for (let y = 0; y < this.term.rows; y++) {
      const line = buf.getLine(buf.baseY + y), row: DrawnCell[] = [];
      for (let x = 0; x < this.term.cols; x++) {
        const c = line?.getCell(x, cell);
        row.push(c ? { ch: c.getChars(), dim: c.isDim() !== 0, inverse: c.isInverse() !== 0, fg: fg(c) } : { ch: '', dim: false, inverse: false, fg: '' });
      }
      rows.push(row);
    }
    return { rows, cursor: { row: buf.cursorY, col: buf.cursorX, visible: this.cursorShown }, drawing: this.term.modes.synchronizedOutputMode };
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
