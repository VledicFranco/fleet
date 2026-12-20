// The one home of what a session asks (docs/spec.md «State transitions»): every permission whose hook came, with what was answered to it, whether its
// turn ended beside it, and the dialog it was seen with. Agents ask side by side and Claude Code shows one dialog at a time, so which question stands on
// the screen is worked out here, and all else follows from it: the card, whether an answer may be typed, whether a prompt may, and when a question is
// over. Pure: hooks, screens, typed answers and the time are passed in.
import { promptRefusal, sameQuestion, type Asked, type SessionInfo } from '@fleet/protocol';
import { asksFor, hasAll, mayAskFor, sameDialog, type Given, type ScreenClass } from '@fleet/claude';
import type { HookOutcome } from './signals.ts';

/** A dialog is gone after this long without one: longer than it takes to draw the screen anew. */
export const DIALOG_GONE_MS = 700;
/** The same where nothing but an answer says so: longer than the screen between two dialogs, or an answer that is still on its way to one. */
const ANSWERED_GONE_MS = 3000;
/** Longer than a dialog takes to be drawn once its hook has come, other hooks that run before it included. */
const DIALOG_DRAWN_MS = 5000;
/** A key that was lost while the dialog was drawn can be typed again after this long. */
const ANSWER_MS = 5000;
/** How long a question that is not asked any more is remembered, for its dialog to come or its call to end. */
const REMEMBERED_MS = 10 * 60_000;
/** Claude Code has drawn its dialog anew this long after its terminal changed its size. */
const REDRAWN_MS = 3000;

const NOTHING = 'It asks for nothing now';
const WHICH = 'It asks for more than one thing at once, or its screen shows another question than this: answer in its terminal';
/** A menu no hook told of, such as one a slash command opened: the Enter after the words would take its marked entry. */
const MENU_OPEN = 'It asks to choose from a menu in its terminal: choose or close that first';

interface Question {
  asked: Asked;
  /** What its call was given, which is what a dialog draws of it. */
  given: Given;
  /** Only its dialog is known, with the little that says: its hook has not come. */
  read: boolean;
  /** What Fleet typed into its dialog, and all that was on the screen of that one then; null: no dialog was. */
  answered: { at: number; yes: boolean; end: string | null } | null;
  /** After the answer something else was drawn that does not say whose it is: its key can have been lost, or it is the next one's. */
  unsure: boolean;
  /** When a dialog last stood there that can have been its, while no one could tell; null: none did. After the prompt box only its own words make one its. */
  maybeAt: number | null;
  /** Its turn ended beside it: from then on a screen without a menu is enough to end it. */
  ended: boolean;
  /** The dialog it was last seen with, all of it if it ever was on the screen; null: none was drawn yet. */
  dialog: ScreenClass['dialog'] | null;
  /** Another one's dialog took the place of its own: it was answered in the terminal, unless its own is drawn again. */
  passed: boolean;
  /** Since when it is not asked any more. It stays for its call's end, which must not end another one with the same words, or for its dialog to come. */
  goneAt: number | null;
}

const at = (q: Question): number => Date.parse(q.asked.at ?? '') || 0;

type Dialog = ScreenClass['dialog'];
const trimmed = (own: readonly string[]): string[] => { const l = own.map((s) => s.trim()); while (l[0] === '') l.shift(); while (l.at(-1) === '') l.pop(); return l; };
/** One dialog, its top on the screen, with Claude Code's explanation opened in one look and not in the other. */
function explains(x: Dialog, y: Dialog): boolean {
  const a = trimmed(x.own), b = trimmed(y.own), [s, l] = a.length < b.length ? [a, b] : [b, a];
  return x.text !== '' && y.text !== '' && x.said[0] === y.said[0] && x.tool === y.tool && x.asks === y.asks && s.length > 0 && l.length > s.length + 1 && l[s.length] === '' && s.every((v, i) => v === l[i]);
}
const same = (a: Asked, b: { tool: string; summary: string }): boolean => a.tool === b.tool && a.summary === b.summary;

export class Questions {
  /** The screen as last read. */
  screen: ScreenClass | null = null;
  private all: Question[] = [];
  /** The last one whose dialog stood on the screen, and whether the dialog that stands there now is known to be its. */
  private shown: Question | null = null;
  private told = false;
  /** When a menu and when the prompt box was last seen, and since when no menu is. */
  private menuAt = 0;
  private boxAt = 0;
  private noMenuAt: number | null = null;
  /** When the terminal last changed its size with no prompt box seen since, and whether what is drawn now is drawn because of that. */
  private sizedAt = -Infinity;
  private sized = false;
  /** When Fleet last typed a no. */
  private noAt = 0;
  /** How the turn goes on once nothing is asked, where a hook or an answer has said it. */
  private then: 'busy' | 'idle' | null = null;

  private get waiting(): Question[] { return this.all.filter((q) => q.goneAt === null); }
  private get asking(): Question[] { return this.waiting.filter((q) => !q.passed); }
  private get current(): Question | null { const a = this.asking, sure = a.filter((q) => !q.unsure); return sure.find((q) => q === this.shown) ?? sure[0] ?? a[0] ?? null; }
  /** What the owner is asked: the question on the screen, else the first one that waits; one that was answered and may still stand there comes last. */
  get card(): Asked | null { return this.current?.asked ?? null; }
  /** The state once nothing is asked any more. */
  get next(): 'busy' | 'idle' { return this.then ?? (this.screen?.busy ? 'busy' : 'idle'); }

  // ------------------------------------------------------------------ what hooks say
  hook(o: HookOutcome, now: number): void {
    if (o.asked) this.ask({ ...o.asked, at: new Date(now).toISOString() }, o.given);
    if (o.ran) this.end(o.ran);
    // A turn can end, and the next prompt be taken, beside a question whose dialog stands: then only the screen ends it.
    if (o.turnEnded || (o.promptTaken && this.screen?.menu)) for (const q of this.all) q.ended = true;
    else if (o.promptTaken) for (const q of this.waiting) this.leave(q, now);
    if (o.turnEnded || o.promptTaken) this.then = o.turnEnded ? 'idle' : 'busy';
  }

  private ask(asked: Asked, given: Given): void {
    // A dialog that was read before this hook came is this call's, unless it speaks against that: another tool's, or with other words in it.
    const c = this.screen, read = c?.menu && (asksFor(c, { ...asked, ...given }) !== null || (this.asking.length === 1 && mayAskFor(c, asked))) && this.waiting.find((q) => q.read);
    if (read) { Object.assign(read, { asked, given, read: false }); return; }
    if (!this.waiting.length) this.then = null;
    this.all.push({ asked, given, read: false, answered: null, unsure: false, maybeAt: null, ended: false, dialog: null, passed: false, goneAt: null });
  }

  /** A call ended, done or failed. Of two with the same words the one that was answered, or left the screen, is it. */
  private end(call: { tool: string; summary: string }): void {
    const those = this.all.filter((q) => same(q.asked, call)), q = those.find((x) => x.answered) ?? those.find((x) => x.goneAt !== null) ?? those[0];
    this.all = this.all.filter((x) => x !== q);
  }

  // ------------------------------------------------------------------ what the screen says
  /** The terminal has another size: of the dialog that stands there more or less is on the screen now. */
  resized(now: number): void { this.sizedAt = now; }

  /**
   * Whether the dialog that stands there is the one it was last seen with. Of two looks with a new size between them one may have no more than the question;
   * of two with Claude Code's explanation opened in one, that one has all the lines of the other's own and more, after a blank one.
   */
  private still(q: Question, c: ScreenClass): boolean {
    if (!q.dialog) return false;
    const { end } = q.dialog, now = c.dialog.end;
    return sameDialog(q.dialog, c.dialog) || (this.sized && (end.endsWith(now) || now.endsWith(end))) || explains(q.dialog, c.dialog);
  }
  /** It is seen with this one: of the same dialog the look that had all of it is kept, which the next one can be told from. */
  private seen(q: Question, c: ScreenClass): void { if (c.dialog.text || !q.dialog?.text || !this.still(q, c)) q.dialog = c.dialog; }

  /**
   * Whose dialog stands there, and what is over because none does. True: look again in a moment, time alone can end one. That a dialog is not
   * recognised (any more) proves nothing: only the prompt box does, or the turn's end or an answer where no menu stands, so that a box
   * Fleet does not know holds nothing for good.
   */
  see(c: ScreenClass, now: number): boolean {
    this.screen = c;
    if (c.box) this.sizedAt = -Infinity;
    this.sized = now - this.sizedAt < REDRAWN_MS;
    this.all = this.all.filter((q) => q.goneAt === null || now - q.goneAt < REMEMBERED_MS);
    if (c.menu) { this.menuAt = now; this.noMenuAt = null; this.look(c, now); return false; }
    this.noMenuAt ??= now;
    if (c.box) this.boxAt = now;
    let again = false;
    for (const q of this.waiting) {
      const sure = c.box || q.ended, seen = q.dialog !== null;
      const ms = sure ? (seen ? DIALOG_GONE_MS : DIALOG_DRAWN_MS) : seen && q.answered ? ANSWERED_GONE_MS : Infinity;
      if (now - (seen ? this.noMenuAt : Math.max(at(q), this.menuAt)) >= ms) this.leave(q, now);
      else again ||= ms !== Infinity;
    }
    return again;
  }

  private look(c: ScreenClass, now: number): void {
    const was = this.waiting.find((q) => q === this.shown && q.answered);
    if (was?.answered) {
      // Answered, it is over once the prompt box stood there, something that speaks against it, or another question's words do (below). What is the
      // same is still its dialog. (An Esc can come before that.) Of anything else nobody knows: its key can have been lost, and the dialog be drawn anew in
      // another size or with its explanation opened, which Claude Code can do by itself. One that was only read is no more than the dialog it was read from.
      const a = was.answered, alike = (a.end ?? c.dialog.end) === c.dialog.end, late = now - a.at >= ANSWER_MS;
      if (this.boxAt > a.at || (!alike && (was.read || this.fits(was, c) === null))) this.leave(was, now);
      else if (alike && !late) return;
      else { was.unsure ||= !alike; if (late) was.answered = null; } // the key was lost: it still asks
    }
    // One that was only read is no more than its dialog.
    this.all = this.all.filter((q) => !q.read || this.still(q, c));
    const q = this.whose(c);
    this.told = q !== null;
    if (q && this.shown?.answered && this.shown !== q && this.shown.goneAt === null) this.leave(this.shown, now);
    else if (q && this.shown && this.shown !== q) {
      // The very dialog that it was thought to have is this one's: it was not seen yet, and waits for its own.
      if (this.shown.goneAt === null && this.still(this.shown, c)) Object.assign(this.shown, { dialog: null, passed: false });
      else this.shown.passed = this.shown.dialog !== null;
    }
    if (q) { this.shown = q; q.goneAt = null; q.passed = q.unsure = false; }
    // No hook told of it (yet). Not beside one that did: that card says more than this one could.
    else if (c.permission && !this.asking.length) {
      this.shown = { asked: { ...c.permission, at: new Date(now).toISOString() }, given: {}, read: true, answered: null, unsure: false, maybeAt: null, ended: false, dialog: c.dialog, passed: false, goneAt: null };
      this.all.push(this.shown);
      this.told = true;
    }
  }

  /**
   * The question that the open dialog asks: the one whose words stand on it best, at every look anew, so that a hook that comes after its dialog still
   * takes it from one that only could be it; else the only one that it can be. Null: the screen does not tell. One that left counts too, after those
   * that wait: if its dialog never came and this one has its words, or if this is the very dialog it was seen with. And where nothing fits, a dialog that
   * Fleet cannot read is still the only question's, if it was not seen yet.
   * A question is ruled out only by what speaks against it, and where two that differ are not, however much better one fits, the dialog does not tell.
   * One that was seen with another dialog can still be what is asked (the same one drawn taller, shorter or otherwise) and needs all its words on this one
   * to be it: without them it is in doubt (one that was answered and may still stand there, too, blocks the others all the same). So is one that can have
   * stood there beside that before the prompt box came back, until its own words stand there.
   */
  private whose(c: ScreenClass): Question | null {
    const open = this.all.filter((q) => !q.answered || (q.unsure && q.goneAt === null)).flatMap((q) => {
      const gone = q.goneAt !== null, fits = this.fits(q, c);
      if (fits === null || (gone && !(q.dialog === null ? fits > 1 : c.dialog.text && this.still(q, c)))) return [];
      // (Of one that was answered and may still stand there only its very dialog, its top on the screen, is no guess.)
      const doubt = q.dialog !== null ? !(this.still(q, c) && (!q.unsure || c.dialog.text)) && !hasAll(fits) : q.maybeAt !== null && this.boxAt > q.maybeAt && fits <= 1;
      return [{ q, gone, doubt }];
    }).sort((a, b) => Number(a.gone) - Number(b.gone));
    // (Not where the dialog is one of its own tool's that Fleet reads and that speaks against it.)
    const [lone, more] = this.asking, mine = lone && c.dialog.tool === lone.asked.tool && this.fits(lone, c) === null;
    const only = lone && !more && !lone.answered && !mine && (lone.dialog === null || this.still(lone, c)) && mayAskFor(c, lone.asked) ? lone : null;
    const q = !open.length ? only : open.every((o) => !o.doubt && same(o.q.asked, open[0].q.asked)) ? open[0].q : null;
    if (q) this.seen(q, c);
    else if (open.some((o) => o.q.unsure)) for (const o of open) if (!o.gone && o.q.dialog === null) o.q.maybeAt = this.menuAt;
    return q;
  }

  /** How well this dialog says that it asks this. */
  private fits(q: Question, c: ScreenClass): number | null { return q.read ? 1 : asksFor(c, { ...q.asked, ...q.given }); }

  private leave(q: Question, now: number): void {
    q.goneAt = now;
    // Not remembered: one that was only read; a no, which has no call that ends; and what was not drawn after a no, which takes the rest of its turn along.
    if (q.read || (q.answered && !q.answered.yes) || (q.dialog === null && at(q) <= this.noAt)) this.all = this.all.filter((x) => x !== q);
  }

  // ------------------------------------------------------------------ what may be typed
  /** Why an answer must not be typed now, or null. `asked`: the question it was given to. */
  refusesAnswer(asked: Asked | undefined, now: number): string | null {
    const q = this.current;
    if (!q || this.screen?.box || (q.answered && now - q.answered.at < ANSWER_MS)) return NOTHING;
    if (asked && !sameQuestion(asked, q.asked)) return 'It no longer asks that: look at what it asks now';
    return (this.screen?.menu ? this.told && q === this.shown : this.asking.length === 1) ? null : WHICH;
  }

  /** An answer was typed. */
  answer(yes: boolean, now: number): void {
    const q = this.current;
    if (!q) return;
    this.shown = q;
    const c = this.screen?.menu ? this.screen : null;
    q.answered = { at: now, yes, end: c?.dialog.end ?? q.dialog?.end ?? null };
    if (!yes) this.noAt = now;
    if (c) this.seen(q, c);
    // After a yes the turn goes on, whatever the screen shows of it, unless it ended beside the question. A no can end it with no hook at all.
    this.then = yes ? this.then ?? 'busy' : this.then === 'idle' ? 'idle' : null;
  }

  /** Why no words may be typed now, or null. A menu counts whatever the state: a turn can end beside it. */
  refusesPrompt(info: Pick<SessionInfo, 'state' | 'gate'>): string | null {
    return promptRefusal(this.screen?.permission ? { state: 'awaiting-permission' } : info) ?? (this.screen?.menu ? MENU_OPEN : null);
  }
}
