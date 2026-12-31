// Messages that come with a mark (`session.marked`): each is typed into its session once, however often it is sent. Its page sends one
// again when nothing came back for it, and the hub that hears it, or this node, may be another process by then. So a mark is written down
// beside the session's other files before its words are typed, and what became of them once that is known. The words are not. A file that is
// there and cannot be read is not taken for one without marks: of a message sent before this node started nobody can tell then.
import fs from 'node:fs';
import { MARK_KEPT_MS, type RpcResults } from '@fleet/protocol';
import { loggedCode, writeJsonAtomic } from '../util.ts';
import { KEYS_MEANWHILE } from './note.ts';

type Became = NonNullable<RpcResults['session.marked']>;
/** Without `became` this node ended before it could tell: the words may have been typed or not. */
interface Mark { mark: string; at: number; became?: Became }
/** `lost`: marks from before then were in a file that could not be read. */
interface Kept { marks: Mark[]; lost?: number }

const said = (e: unknown): string => (e instanceof Error ? e.message : String(e));
function read(text: string): Kept {
  const v = JSON.parse(text) as Partial<Kept> | null;
  if (!Array.isArray(v?.marks) || !v.marks.every((m: Partial<Mark> | null) => typeof m?.mark === 'string' && typeof m.at === 'number') || !['number', 'undefined'].includes(typeof v.lost)) throw new Error('it holds no marks');
  return v as Kept;
}

export class Marks {
  private readonly typing = new Map<string, Promise<Became>>();
  private all: Kept | null = null;
  /** Whatever the file holds before this one writes it was given to a node before this one. */
  private readonly began = Date.now();

  /** `keysAt`: when keys were last typed into its terminal. */
  constructor(private readonly file: () => string, private readonly keysAt: () => number) {}

  /** What became of the message with this mark, first sent at `sentAt`: known once it is typed. Null: none came here. */
  async became(mark: string, sentAt: number): Promise<Became | null> { return this.known(mark, sentAt); }

  /**
   * Types it with `type` the first time its mark comes; any other time answers what became of it then. Refused where keys came into its terminal
   * since it was first sent, as any prompt whose turn comes after them is (note.ts, inTurn). Throws when the mark cannot be written down: then nothing is typed.
   */
  async once(mark: string, sentAt: number, type: () => Promise<RpcResults['session.submit']>): Promise<Became> {
    const known = this.known(mark, sentAt);
    if (known) return known;
    const mine: Mark = { mark, at: Date.now() }, since = mine.at - MARK_KEPT_MS, { marks, lost = 0 } = this.kept();
    try { this.keep({ marks: [...marks.filter((m) => m.at > since), mine], ...(lost > since ? { lost } : {}) }); } catch (e) { throw new Error(`not sent: its computer could not write down that it was going to (${loggedCode('that a message is about to be typed could not be written down', e)})`); }
    const typed: Promise<Became> = this.keysAt() >= sentAt ? Promise.resolve({ refused: KEYS_MEANWHILE }) : type().catch((e: unknown) => ({ refused: said(e) }));
    const became = typed.then((b) => { this.tell(mine, b); return b; });
    this.typing.set(mark, became);
    return became;
  }

  private known(mark: string, sentAt: number): Promise<Became> | Became | null {
    const { marks, lost } = this.kept(), m = marks.find((x) => x.mark === mark);
    if (m) return this.typing.get(mark) ?? m.became ?? { unknown: true };
    return lost !== undefined && sentAt <= lost ? { unknown: true } : null;
  }

  /** The words are in, or not: whatever becomes of the file, that is what is answered. */
  private tell(mine: Mark, became: Became): void {
    this.typing.delete(mine.mark);
    const kept = this.kept(), now = { ...kept, marks: kept.marks.map((m) => (m === mine ? { ...m, became } : m)) };
    try { if (fs.existsSync(this.file())) this.keep(now); } catch (e) { console.error(`[fleet-node] what became of a message could not be written down: ${said(e)}`); }
    this.all = now;
  }

  private keep(all: Kept): void {
    writeJsonAtomic(this.file(), all, 0o600);
    this.all = all;
  }

  private kept(): Kept {
    if (this.all) return this.all;
    try { return this.all = read(fs.readFileSync(this.file(), 'utf8')); } catch (e) {
      if ((e as { code?: string }).code === 'ENOENT') return this.all = { marks: [] };
      console.error(`[fleet-node] ${this.file()} could not be read: ${said(e)}`);
      return { marks: [], lost: this.began }; // looked at again the next time: another program may only have held it
    }
  }
}
