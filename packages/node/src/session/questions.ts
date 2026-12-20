// The one home of what a session asks (docs/spec.md «State transitions»): every permission whose hook came, with what was answered to it, whether its
// turn ended beside it, and the dialog it was seen with. Agents ask side by side and Claude Code shows one dialog at a time, so which question stands on
// the screen is worked out here, and all else follows from it: the card, whether an answer may be typed, whether a prompt may, and when a question is
// over. Pure: hooks, screens, typed answers and the time are passed in.
import { promptRefusal, sameQuestion, type Asked, type SessionInfo } from '@fleet/protocol';
import { asksFor, hasAll, mayAskFor, retitled, sameCall, sameDialog, type Given, type ScreenClass } from '@fleet/claude';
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
/** Longer than a hook takes to come after its dialog was drawn, where Claude Code draws it while the hook is still on its way. */
export const HOOK_MS = 250;

const NOTHING = 'It asks for nothing now';
const WHICH = 'It asks for more than one thing at once, or its screen shows another question than this: answer in its terminal';
const LOST = 'A hook did not reach Fleet, so the dialog can be one that it does not know of: answer in its terminal';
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
/** Its blocks, between blank lines, each without spaces: the same at any width. */
const blocks = (own: readonly string[]): string[] => own.map((l) => l.replace(/\s+/g, '')).join('\n').split(/\n{2,}/).map((b) => b.replaceAll('\n', '')).filter(Boolean);
/** One dialog, its top on the screen, with Claude Code's explanation opened in one look and not in the other: all the blocks of the one, then more. */
function explains(x: Dialog, y: Dialog): boolean {
  const a = blocks(x.own), b = blocks(y.own), [s, l] = a.length < b.length ? [a, b] : [b, a];
  return x.text !== '' && y.text !== '' && x.tool === y.tool && x.asks === y.asks && s.length > 0 && l.length > s.length && s.every((v, i) => v === l[i]);
}
const same = (a: Asked, b: { tool: string; summary: string }): boolean => a.tool === b.tool && a.summary === b.summary;
/** The same call: the card says the same, and it was given the same (a card shows only some of it). */
const alike = (a: Question, b: Question): boolean => sameCall({ ...a.asked, ...a.given }, { ...b.asked, ...b.given });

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
  /** Since when the dialog that stands there has stood there. */
  private dialogAt = 0;
  /** When a hook was last cut off on its way, and the dialog that stood there then, its top on the screen. */
  private lostAt = -Infinity;
  private lostOn: ScreenClass['dialog'] | null = null;
  /** The questions that the dialog last looked at can be, where it does not tell which. */
  private could: Question[] = [];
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
    if (o.ran) this.end(o.ran, o.given);
    // A turn can end, and the next prompt be taken, beside a question whose dialog stands: then only the screen ends it.
    if (o.turnEnded || (o.promptTaken && this.screen?.menu)) for (const q of this.all) q.ended = true;
    else if (o.promptTaken) {
      if (!this.screen?.busy && this.saidNo()) this.noAt = now;
      for (const q of this.waiting) this.leave(q, now);
    }
    if (o.turnEnded || o.promptTaken) this.then = o.turnEnded ? 'idle' : 'busy';
  }

  private ask(asked: Asked, given: Given): void {
    // A dialog that was read before this hook came is this call's, unless it speaks against that: another tool's, or with other words in it.
    const c = this.screen, call = { ...asked, ...given }, f = c?.menu ? asksFor(c, call) : null, fits = f !== null, read = c?.menu && (fits || (this.asking.length === 1 && mayAskFor(c, call))) && this.waiting.find((q) => q.read);
    if (read) { Object.assign(read, { asked, given, read: false }); return; }
    // The dialog that stands there was taken for another one's before this hook came, and this call's words stand there too: it can be this one's, and
    // that one was not surely seen.
    const s = this.shown;
    if (c && f !== null && f > 1 && s && !s.answered && !s.read && s.goneAt === null && this.still(s, c) && !same(s.asked, asked)) s.dialog = null;
    if (!this.waiting.length) this.then = null;
    this.all.push({ asked, given, read: false, answered: null, unsure: false, maybeAt: null, ended: false, dialog: null, passed: false, goneAt: null });
  }

  /** A call ended, done or failed. Of two with the same words the one that was answered, or left the screen, is it. */
  private end(call: { tool: string; summary: string }, given: Given): void {
    // Of two calls with the same words, the one given the same: the other one's question still waits, and its dialog is still to come.
    const all = this.all.filter((q) => same(q.asked, call)), exact = all.filter((q) => JSON.stringify(q.given) === JSON.stringify(given)), those = exact.length ? exact : all;
    const q = those.find((x) => x.answered) ?? those.find((x) => x.goneAt !== null) ?? those[0];
    this.all = this.all.filter((x) => x !== q);
  }

  // ------------------------------------------------------------------ what the screen says
  /** A hook was cut off on its way: until the prompt box comes back any dialog can be one that no hook told of, and is not answered here, but for the
   *  very one that had stood there for a while then, its top on the screen and all its words the same: an earlier hook's, since Claude Code draws a
   *  dialog only after its hook. (Another one can look the same where only its end is drawn, and replace it with no look between.) */
  lost(now: number): void {
    this.lostAt = now;
    this.lostOn = this.screen?.menu && this.screen.dialog.text && this.dialogAt <= now - HOOK_MS ? this.screen.dialog : null;
  }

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
    if (c.menu && !(this.screen?.menu && sameDialog(this.screen.dialog, c.dialog))) this.dialogAt = now;
    this.screen = c;
    if (c.box) this.sizedAt = -Infinity;
    this.sized = now - this.sizedAt < REDRAWN_MS;
    this.all = this.all.filter((q) => q.goneAt === null || now - q.goneAt < REMEMBERED_MS);
    if (c.menu) { this.menuAt = now; this.noMenuAt = null; this.look(c, now); return false; }
    this.noMenuAt ??= now;
    if (c.box) this.boxAt = now;
    if (c.box && !c.busy && now - this.noMenuAt >= DIALOG_GONE_MS && this.saidNo()) this.noAt = Math.max(this.noAt, this.noMenuAt);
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
      if (this.boxAt > a.at || (!alike && ((was.read && !this.still(was, c)) || this.fits(was, c) === null))) this.leave(was, now);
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
      // (One that left with its dialog seen, and no prompt box since, can still stand there: a look at that dialog without its top, or at nothing but a
      // question, says nothing, and no other one is answered on it.)
      const blocks = gone && q.dialog !== null && !c.dialog.text && this.boxAt < q.goneAt! && (this.still(q, c) || c.dialog.end.length <= c.dialog.asks.length);
      if (fits === null || (gone && !blocks && !(q.dialog === null ? fits > 1 : c.dialog.text && this.still(q, c)))) return [];
      // (Of one that was answered and may still stand there only its very dialog, its top on the screen, is no guess. One seen only without its top was
      // seen with nothing that tells: this one does, unless it is a dialog of its tool on which its words are not found.)
      const known = q.dialog !== null && (q.dialog.text !== '' || q.unsure || !c.dialog.text || fits === 1);
      const doubt = blocks || (known ? !(this.still(q, c) && (!q.unsure || c.dialog.text)) && !hasAll(fits) : q.maybeAt !== null && this.boxAt > q.maybeAt && fits <= 1);
      return [{ q, gone, doubt, fits }];
    }).sort((a, b) => Number(a.gone) - Number(b.gone))
      // A dialog read from the screen is a hooked one's where that one's words stand there.
      .filter((o, _, all) => !o.q.read || !all.some((x) => !x.q.read && x.fits > 1));
    // (Not where the dialog is one of its own tool's that Fleet reads and that speaks against it.)
    const [lone, more] = this.asking, mine = lone && c.dialog.tool === lone.asked.tool && this.fits(lone, c) === null;
    const only = lone && !more && !lone.answered && !mine && (lone.dialog === null || this.still(lone, c)) && mayAskFor(c, { ...lone.asked, ...lone.given }) ? lone : null;
    const q = !open.length ? only : open.every((o) => !o.doubt && alike(o.q, open[0].q)) ? open[0].q : null;
    this.could = q ? [] : open.filter((o) => !o.gone).map((o) => o.q);
    if (q) this.seen(q, c);
    else if (open.some((o) => o.q.unsure)) for (const o of open) if (!o.gone && o.q.dialog === null) o.q.maybeAt = this.menuAt;
    return q;
  }

  /** How well this dialog says that it asks this. */
  private fits(q: Question, c: ScreenClass): number | null { return q.read ? 1 : q.dialog && retitled(q.dialog, c.dialog) ? null : asksFor(c, { ...q.asked, ...q.given }); }

  /** A dialog left for the prompt box with no spinner over it, or for a new prompt, without its call ending: a no in the terminal, which ends the turn
   *  and takes the rest of it along. (A yes runs the call under the spinner, the box drawn too, and so does an answer to what the sandbox asks.) The
   *  dialog was a question's, read from the screen too, or could be some, twins. Not one answered here: that answer is known. */
  private saidNo(): boolean { return this.waiting.some((q) => (q.dialog !== null || this.could.includes(q)) && !q.answered); }

  private leave(q: Question, now: number): void {
    q.goneAt = now;
    // Not remembered: one that was only read; a no, which has no call that ends; and what was not drawn after a no, which takes the rest of its turn along.
    // (One whose dialog was seen is, even after a no said in the terminal, which is only inferred: where it was a yes, its call's end must find it.)
    if (q.read || (q.answered && !q.answered.yes) || (q.dialog === null && at(q) <= this.noAt)) this.all = this.all.filter((x) => x !== q);
  }

  // ------------------------------------------------------------------ what may be typed
  /** How long an answer waits before it is looked at: a dialog that has only just come can be one whose hook is on its way, which can change whose it is. */
  settlesIn(now: number): number { return this.screen?.menu ? Math.max(0, this.dialogAt + HOOK_MS - now) : 0; }

  /** Why an answer must not be typed now, or null. `asked`: the question it was given to. */
  refusesAnswer(asked: Asked | undefined, now: number): string | null {
    const q = this.current;
    if (!q || this.screen?.box || (q.answered && now - q.answered.at < ANSWER_MS)) return NOTHING;
    if (asked && !sameQuestion(asked, q.asked)) return 'It no longer asks that: look at what it asks now';
    const d = this.screen?.menu ? this.screen.dialog : null, stood = this.lostOn;
    if (this.lostAt > this.boxAt && !(d?.text && stood && d.text === stood.text && d.end === stood.end)) return LOST;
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
