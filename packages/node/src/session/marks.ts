// Messages that come with a mark (`session.marked`): each is typed into its session once, however often it is sent. Its page sends one
// again when nothing came back for it, and the hub that hears it, or this node, may be another process by then. So a mark is written down
// beside the session's other files before its words are typed, and what became of them once that is known. The words are not.
import fs from 'node:fs';
import { MARK_KEPT_MS, type RpcResults } from '@fleet/protocol';
import { writeJsonAtomic } from '../util.ts';

type Became = NonNullable<RpcResults['session.marked']>;
/** Without `became` this node ended before it could tell: the words may have been typed or not. */
interface Mark { mark: string; at: number; became?: Became }

const said = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class Marks {
  private readonly typing = new Map<string, Promise<Became>>();
  private marks: Mark[] | null = null;

  constructor(private readonly file: () => string) {}

  /** What became of the message with this mark: known once it is typed. Null: none came here. */
  async became(mark: string): Promise<Became | null> { return this.known(mark); }

  /** Types it with `type` the first time its mark comes; any other time answers what became of it then. Throws when the mark cannot be written down: then nothing is typed. */
  async once(mark: string, type: () => Promise<RpcResults['session.submit']>): Promise<Became> {
    const known = this.known(mark);
    if (known) return known;
    const mine: Mark = { mark, at: Date.now() };
    this.keep([...this.kept().filter((m) => m.at > mine.at - MARK_KEPT_MS), mine]);
    const became = type().catch((e: unknown): Became => ({ refused: said(e) })).then((b) => { this.tell(mine, b); return b; });
    this.typing.set(mark, became);
    return became;
  }

  private known(mark: string): Promise<Became> | Became | null {
    const m = this.kept().find((x) => x.mark === mark);
    return this.typing.get(mark) ?? (m ? m.became ?? { unknown: true } : null);
  }

  /** The words are in, or not: whatever becomes of the file, that is what is answered. */
  private tell(mine: Mark, became: Became): void {
    this.typing.delete(mine.mark);
    const now = this.kept().map((m) => (m === mine ? { ...m, became } : m));
    try { if (fs.existsSync(this.file())) this.keep(now); } catch (e) { console.error(`[fleet-node] what became of a message could not be written down: ${said(e)}`); }
    this.marks = now;
  }

  private keep(marks: Mark[]): void {
    writeJsonAtomic(this.file(), marks, 0o600);
    this.marks = marks;
  }

  private kept(): Mark[] {
    if (this.marks) return this.marks;
    let read: unknown;
    try { read = JSON.parse(fs.readFileSync(this.file(), 'utf8')); } catch (e) { if ((e as { code?: string }).code !== 'ENOENT') console.error(`[fleet-node] ${this.file()} could not be read: ${said(e)}`); }
    return this.marks = Array.isArray(read) ? read as Mark[] : [];
  }
}
