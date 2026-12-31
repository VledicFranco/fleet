// The one home of what a session asks (docs/spec.md «State transitions»): every permission whose hook came, with what was answered to it, whether its
// turn ended beside it, and the dialog it was seen with. Agents ask side by side and Claude Code shows one dialog at a time, so which question stands on
// the screen is worked out here, and all else follows from it: the card, whether an answer may be typed, whether a prompt may, and when a question is
// over. Pure: hooks, screens, typed answers and the time are passed in.
import { asksToChoose, CHOOSE_THERE, KEYS, keysCanAnswer, MENU_OPEN, NETWORK, promptRefusal, sameQuestion, TRUSTS, type Asked, type SessionInfo } from '@fleet/protocol';
import { answerKey, asksFor, close, hasAll, mayAskFor, retitled, sameCall, sameDialog, type Given, type ScreenClass } from '@fleet/claude';
import type { HookOutcome } from './signals.ts';

/** Why an answer is not typed into a dialog whose options hold none that does what was asked: someone answers in its terminal. */
const NO_SUCH_YES = {
  1: 'It asks to choose, and no option there is a yes to this alone: answer in its terminal',
  2: 'It asks to choose, and no option there says not to ask again: answer in its terminal',
};

/** Why no words go in where nothing is asked and no prompt box stands: they would be lost in that page, or be keys to it. */
const USAGE_OPEN = 'It shows its settings and usage page in the place of its prompt box: close that first, with esc, in its terminal';

/** Why no yes is typed into a question that no hook told of and whose title is not on the screen, or none that Fleet knows: it can be a permission, and it can be one of Claude's own. */
const UNKNOWN_KIND = 'It asks something, and Fleet cannot see what kind of question it is: answer in its terminal';

/** The key that answers `choice` (1 yes, 2 yes and never ask again, 3 no) to a dialog with these `options`; throws why none does. `chooses`: why none of them is known to be a yes or a no, whatever its words. */
export function answerKeys(choice: number, options: readonly string[], chooses: string | null = null): string {
  if (chooses && choice !== 3) throw new Error(chooses);
  if (chooses) return KEYS.esc;
  const key = answerKey(choice, options);
  if (key === null) throw new Error(NO_SUCH_YES[choice === 2 ? 2 : 1]);
  return key;
}

/** A dialog is gone after this long without one: longer than it takes to draw the screen anew. */
export const DIALOG_GONE_MS = 700;
/** The same where nothing but an answer says so: longer than the screen between two dialogs, or an answer that is still on its way to one. */
const ANSWERED_GONE_MS = 3000;
/** Longer than a dialog takes to be drawn once its hook has come, other hooks that run before it included. */
const DIALOG_DRAWN_MS = 5000;
/** A key that was lost while the dialog was drawn can be typed again after this long. */
export const ANSWER_MS = 5000;
/** How long a question that is not asked any more is remembered, for its dialog to come or its call to end. */
const REMEMBERED_MS = 10 * 60_000;
/** Claude Code has drawn its dialog anew this long after its terminal changed its size. */
const REDRAWN_MS = 3000;
/** A key was read by what stood there this long after it was typed: where that was the prompt box, it answered no dialog drawn since. */
const KEY_READ_MS = 250;
/** Longer than a hook takes to come after its dialog was drawn, where Claude Code draws it while the hook is still on its way. */
export const HOOK_MS = 250;
/** And longer than Claude Code gives a hook of Fleet's (@fleet/claude's launch.ts, 5 s): one that has not come by then never does. */
export const HOOK_GIVEN_MS = 5000 + HOOK_MS;

const NOTHING = 'It asks for nothing now';
export const MOVED = 'It no longer asks that: look at what it asks now';
/** Keys typed into its terminal, whoever's, can have answered what stands there, and nobody knows with what. */
const KEYED = 'It was given keys that can have answered this a moment ago: look at what it asks in a few seconds';
const WHICH = 'It asks for more than one thing at once, or its screen shows another question than this: answer in its terminal';
const LOST = 'A hook did not reach Fleet, so for 10 minutes any dialog can be one that it does not know of: answer in its terminal';
const KEPT = 'It asks in a dialog that can be that of a call asked before, which Fleet keeps in mind for 10 minutes: look again in a few seconds, else answer in its terminal';

interface Question {
  asked: Asked;
  /** What its call was given, which is what a dialog draws of it. */
  given: Given;
  /** Only its dialog is known, with the little that says: its hook has not come. */
  read: boolean;
  /** What Fleet typed into its dialog, and all that was on the screen of that one then; null: no dialog was. */
  answered: { at: number; yes: boolean; end: string | null } | null;
  /** When keys that can answer its dialog were last typed into the terminal while that stood there; null: none were, or it is asked anew since. */
  keyedAt: number | null;
  /** The prompt box stood since its dialog was last seen: if that very dialog is drawn again, it can be the same call's, asked again. */
  boxSince: boolean;
  /** After the answer something else was drawn that does not say whose it is: its key can have been lost, or it is the next one's. */
  unsure: boolean;
  /** When a dialog last stood there that can have been its, while no one could tell; null: none did. After the prompt box only its own words make one its. */
  maybeAt: number | null;
  /** Its turn ended beside it: from then on a screen without a menu is enough to end it. */
  ended: boolean;
  /** The dialog it was last seen with, all of it if it ever was on the screen; null: none was drawn yet. */
  dialog: ScreenClass['dialog'] | null;
  /** The last one with its top on the screen that was taken for its, also where another call's hook then put that in doubt; null: none was. */
  drawn: ScreenClass['dialog'] | null;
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
/** Words as a screen shows them: without what the card spells out of them (signals.ts, `whole`), and the end of a card that was cut there. */
const seen = (s: string): string => close(s.replace(/\\u\{[0-9a-f]+\}/g, '')), CUT = /… \(\d+ more characters: read them in the terminal\)$/;
/** The same call: the card says the same, and it was given the same (a card shows only some of it). */
const alike = (a: Question, b: Question): boolean => sameCall({ ...a.asked, ...a.given }, { ...b.asked, ...b.given });

export class Questions {
  /** The screen as last read. */
  screen: ScreenClass | null = null;
  private all: Question[] = [];
  /** Those that are over, answered here or their call ended: the same call can be asked again, its dialog drawn before its hook comes. */
  private readonly over = new Set<Question>();
  /** The dialog that stands there can be that of one of those, and its hook be on its way (`askedAgain`). */
  private again = false;
  /** The last one whose dialog stood on the screen, and whether the dialog that stands there now is known to be its. */
  private shown: Question | null = null;
  private told = false;
  /** When a menu and the prompt box were last seen, and since when no menu is. */
  private menuAt = 0;
  private boxAt = 0;
  private noMenuAt: number | null = null;
  /** When the terminal last changed its size with no prompt box seen since, and whether what is drawn now is drawn because of that. */
  private sizedAt = -Infinity;
  private sized = false;
  /** Since when the dialog that stands there has stood there. */
  private dialogAt = 0;
  /** When a permission's hook was last lost: cut off on its way, malformed, or one the session failed on. */
  private lostAt = -Infinity;
  /** When keys that can answer a dialog were last typed while none was known to stand there: it can have been drawn already, and the node not have read it yet. */
  private strayAt = -Infinity;
  /** The dialog that stands there was not told to be anyone's because one that is not asked any more can be its. */
  private kept = false;
  /** How the turn goes on once nothing is asked, where a hook or an answer has said it. */
  private then: 'busy' | 'idle' | null = null;
  /**
   * A hook said that a turn began or goes on, and none since that it ended. The state can say `idle` all the same, by a screen without a spinner once nothing is asked any more: such a turn can work
   * on, or wait at a question whose dialog never came. That somebody stopped it no hook tells.
   */
  turnOpen = false;

  private get waiting(): Question[] { return this.all.filter((q) => q.goneAt === null); }
  /** Those that are not asked any more, as far as they are kept in mind. */
  private get past(): Question[] { return [...this.over, ...this.all.filter((q) => q.goneAt !== null)]; }
  private get asking(): Question[] { return this.waiting.filter((q) => !q.passed); }
  private get current(): Question | null { const a = this.asking, sure = a.filter((q) => !q.unsure); return sure.find((q) => q === this.shown) ?? sure[0] ?? a[0] ?? null; }
  /** What the owner is asked: the question on the screen, else the first one that waits; one that was answered and may still stand there comes last. */
  get card(): Asked | null { return this.current?.asked ?? null; }
  /**
   * Why no option of what is answered now is typed: it is a question with answers of Claude's own, by its hook or by the dialog that stands there, or it can be one, where no hook told
   * of that dialog and its title is none that a permission has (the sandbox's question, which no hook ever tells of, can stand there without its top). Null: it is a permission.
   */
  get chooses(): string | null {
    const q = this.current, c = this.screen, menu = c?.menu ? c : null;
    if (asksToChoose(q?.asked) || menu?.picks) return CHOOSE_THERE;
    return q?.read && q.asked.tool !== NETWORK && !menu?.titled ? UNKNOWN_KIND : null;
  }
  /** Whether what stands there is this question of Claude's own: one of the parts its hook gave, by its last paragraph as far as it is on the screen, or any part of one that has several. Null: no question is seen there, as where the mark is on «Chat about this», under a rule of its own. */
  private partOf(q: Question, c: ScreenClass): boolean | null {
    const asks = seen(c.dialog.asks), parts = q.asked.summary.split('\n').map((l) => seen(l.replace(/ \(several can be chosen\)$/, '')));
    // (One too long for its card is compared as it was given, never let pass: an Esc could go to another.)
    const cut = CUT.test(q.asked.summary) ? seen(q.asked.summary.split('\n').at(-1)!.replace(CUT, '')) : null;
    if (cut) parts.push(...(q.given.values ?? []).map(seen).filter((v) => v.startsWith(cut)));
    return c.tabs || (asks === '' ? null : parts.some((l) => l.endsWith(asks)));
  }
  /** The state once nothing is asked any more. */
  get next(): 'busy' | 'idle' { return this.then ?? (this.screen?.busy ? 'busy' : 'idle'); }

  // ------------------------------------------------------------------ what hooks say
  hook(o: HookOutcome, now: number): void {
    if (o.asked) this.ask({ ...o.asked, at: new Date(now).toISOString() }, o.given);
    if (o.ran) this.end(o.ran, o.given, now);
    // A turn can end, and the next prompt be taken, beside a question whose dialog stands: then only the screen ends it.
    if (o.turnEnded || (o.promptTaken && this.screen?.menu)) for (const q of this.all) q.ended = true;
    else if (o.promptTaken) for (const q of this.waiting) this.leave(q, now);
    if (o.turnEnded || o.promptTaken) this.then = o.turnEnded ? 'idle' : 'busy';
    this.turnOpen = !o.turnEnded && (this.turnOpen || o.asked !== null || o.patch?.state === 'busy');
  }

  private ask(asked: Asked, given: Given): void {
    // A dialog that was read before this hook came is this call's, unless it speaks against that: another tool's, or with other words in it.
    const c = this.screen, call = { ...asked, ...given }, f = c?.menu ? asksFor(c, call) : null, fits = f !== null, read = c?.menu && (fits || (this.asking.length === 1 && mayAskFor(c, call))) && this.waiting.find((q) => q.read);
    if (read) { Object.assign(read, { asked: { ...asked, seenAt: read.asked.at }, given, read: false }); return; }
    // (The same call asked again is another question, also where its dialog stands there already, as a hook can come after it: which of the two it is nobody
    // knows, and the answer to either allows the same. A dialog that came back is asked anew (`anew`), so no answer given before is typed into it. And a call that
    // left can have been let run in the terminal, whose end must not end this one.)
    const s = this.shown;
    // The dialog that stands there was taken for another one's before this hook came, and this call's words stand there too, or its top is off the screen
    // and this call was asked before: it can be this one's, and that one was not surely seen.
    if (c && f !== null && (f > 1 || (this.again && !c.dialog.text && this.past.some((o) => sameCall({ ...o.asked, ...o.given }, call)))) && s && !s.answered && !s.read && s.goneAt === null && this.still(s, c) && !same(s.asked, asked)) Object.assign(s, { dialog: null, boxSince: false });
    if (!this.waiting.length) this.then = null;
    this.all.push({ asked, given, read: false, answered: null, keyedAt: null, boxSince: false, unsure: false, maybeAt: null, ended: false, dialog: null, drawn: null, passed: false, goneAt: null });
  }

  /** A call ended, done or failed. Of two with the same words the one that was answered, or left the screen, is it. */
  private end(call: { tool: string; summary: string }, given: Given, now: number): void {
    // Of two calls with the same words, the one given the same: the other one's question still waits, and its dialog is still to come.
    const all = this.all.filter((q) => same(q.asked, call)), exact = all.filter((q) => JSON.stringify(q.given) === JSON.stringify(given)), those = exact.length ? exact : all;
    const q = those.find((x) => x.answered) ?? those.find((x) => x.goneAt !== null) ?? those[0];
    if (q) this.finish(q, now);
  }

  /** Nothing more is asked of it. If its dialog stood there, or one without its top that is not told to be anyone's, what stands there from now on is another's, or its own call's, asked again. */
  private finish(q: Question, now: number): void {
    this.all = this.all.filter((x) => x !== q);
    if (q === this.shown || !(this.told || this.screen?.dialog.text)) this.dialogAt = now;
    this.remember(q, now);
  }
  private remember(q: Question, now: number): void { q.goneAt ??= now; if (!q.read) this.over.add(q); }

  // ------------------------------------------------------------------ what the screen says
  /** A permission's hook was lost: Fleet knows nothing of that call, so for as long as it would keep a call in mind (10 minutes) any dialog can be its, and
   *  none is answered here, not even the one that stood there then, which the lost call's own can look just like and come in the place of. The screen cannot
   *  say sooner that it is over: the spinner can be off a short screen, and a background agent's dialog comes after the turn. */
  lost(now: number): void { this.lostAt = now; }

  /** The terminal has another size: of the dialog that stands there more or less is on the screen now. */
  resized(now: number): void { this.sizedAt = now; }

  /**
   * Whether the dialog that stands there is the one it was last seen with. Of two looks with a new size between them one may have no more than the question;
   * of two with Claude Code's explanation opened in one, that one has all the lines of the other's own and more, after a blank one.
   */
  private still(q: Question, c: ScreenClass, dialog = q.dialog): boolean {
    if (!dialog) return false;
    const { end } = dialog, now = c.dialog.end;
    return sameDialog(dialog, c.dialog) || (this.sized && (end.endsWith(now) || now.endsWith(end))) || explains(dialog, c.dialog);
  }
  /** It is seen with this one: of the same dialog the look that had all of it is kept, which the next one can be told from. */
  private seen(q: Question, c: ScreenClass): void { if (c.dialog.text) q.drawn = c.dialog; if (c.dialog.text || !q.dialog?.text || !this.still(q, c)) q.dialog = c.dialog; }

  /**
   * Whose dialog stands there, and what is over because none does. True: look again in a moment, time alone can end one. That a dialog is not
   * recognised (any more) proves nothing: only the prompt box does, or the turn's end or an answer where no menu stands, so that a box
   * Fleet does not know holds nothing for good.
   */
  see(c: ScreenClass, now: number): boolean {
    if (c.menu && !(this.screen?.menu && sameDialog(this.screen.dialog, c.dialog))) this.dialogAt = now;
    this.screen = c;
    const free = c.box || c.over; // (what stands over the box is no call's question: that takes its place)
    if (free) this.sizedAt = -Infinity;
    this.sized = now - this.sizedAt < REDRAWN_MS;
    this.all = this.all.filter((q) => q.goneAt === null || now - q.goneAt < REMEMBERED_MS);
    for (const q of this.over) if (now - q.goneAt! >= REMEMBERED_MS) this.over.delete(q);
    // Whether to trust a folder is no call's question, whatever words of one stand there.
    if (c.menu) { this.menuAt = now; this.noMenuAt = null; if (c.trusts) this.told = this.kept = this.again = false; else this.look(c, now); return false; }
    this.noMenuAt ??= now;
    if (free) { this.boxAt = now; for (const q of this.all) q.boxSince = q.dialog !== null; if (now - this.strayAt >= KEY_READ_MS) this.strayAt = -Infinity; }
    let again = false;
    for (const q of this.waiting) {
      const sure = free || q.ended, seen = q.dialog !== null;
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
      else { was.unsure ||= !alike; if (late) this.anew(was, now); } // the key was lost: it still asks, or the same call does again
    }
    // One that was only read is no more than its dialog.
    this.all = this.all.filter((q) => !q.read || this.still(q, c));
    const q = this.whose(c, now);
    this.told = q !== null;
    if (q && this.shown?.answered && this.shown !== q && this.shown.goneAt === null) this.leave(this.shown, now);
    else if (q && this.shown && this.shown !== q) {
      // The very dialog that it was thought to have is this one's: it was not seen yet, and waits for its own.
      if (this.shown.goneAt === null && this.still(this.shown, c)) Object.assign(this.shown, { dialog: null, drawn: null, boxSince: false, passed: false });
      else this.shown.passed = this.shown.dialog !== null;
    }
    if (q) {
      if (q.boxSince || (q.keyedAt !== null && now - q.keyedAt >= ANSWER_MS)) this.anew(q, now);
      this.shown = q; q.goneAt = null; q.passed = q.unsure = false;
      // The website the sandbox asks about, read whole only now (what stands for one that is not has spaces in it): whoever read the card without it has not read this.
      if (q.read && !q.answered && c.permission?.tool === NETWORK && !c.permission.summary.includes(' ') && c.permission.summary !== q.asked.summary) { this.anew(q, now); q.asked = { ...c.permission, at: q.asked.at, seenAt: q.asked.seenAt }; }
    }
    // No hook told of it (yet). Not beside one that did: that card says more than this one could. (Of what the sandbox asks no hook ever tells, and its
    // dialog says all of it: while that stands nothing else can be answered, so it is what the owner is asked. Not twice: one that was read already is this one, in doubt.)
    else if (c.permission && !this.asking.some((x) => x.read || c.permission!.tool !== NETWORK)) {
      this.shown = { asked: { ...c.permission, at: new Date(now).toISOString() }, given: {}, read: true, answered: null, keyedAt: null, boxSince: false, unsure: false, maybeAt: null, ended: false, dialog: c.dialog, drawn: c.dialog, passed: false, goneAt: null };
      this.all.push(this.shown);
      this.told = true;
    }
    // Keys typed as this dialog appeared, before it was read, can have answered it as well as those typed since (`typed`).
    if (this.told && this.shown) { if (now - this.strayAt < ANSWER_MS) this.shown.keyedAt ??= this.strayAt; this.strayAt = -Infinity; }
  }

  /**
   * The question that the open dialog asks: the one whose words stand on it best, at every look anew, so that a hook that comes after its dialog still
   * takes it from one that only could be it; else the only one that it can be. Null: the screen does not tell. One that left counts too, after those
   * that wait: if its dialog never came and this one does not speak against it (one of its tool, or with its words, or without its top), or if this is
   * the very dialog it was seen with. After the prompt box that is the same call's, asked again, whose hook is still to come: it is asked anew (`look`), and
   * stays in the way of another call that this could be the dialog of. So does one that is over, while its hook can come (`askedAgain`). And where nothing fits, a dialog that
   * Fleet cannot read is still the only question's, if it was not seen yet.
   * A question is ruled out only by what speaks against it, and where two that differ are not, however much better one fits, the dialog does not tell.
   * One that was seen with another dialog can still be what is asked (the same one drawn taller, shorter or otherwise) and needs all its words on this one
   * to be it: without them it is in doubt (one that was answered and may still stand there, too, blocks the others all the same). So is one that can have
   * stood there beside that before the prompt box came back, until its own words stand there.
   */
  private whose(c: ScreenClass, now: number): Question | null {
    const open = this.all.filter((q) => !q.answered || (q.unsure && q.goneAt === null)).flatMap((q) => {
      const gone = q.goneAt !== null, fits = this.fits(q, c);
      // (One that left with its dialog seen, and no prompt box since, can still stand there: a look at that dialog without its top, or at nothing but a
      // question, says nothing, and no other one is answered on it.)
      const blocks = gone && q.dialog !== null && !c.dialog.text && this.boxAt < q.goneAt! && (this.still(q, c) || c.dialog.end.length <= c.dialog.asks.length);
      // (So can one that left before its dialog came, which can still come late: where this one has no top on the screen, it can be that one's; and where
      // it does not speak against it, as where it is cut before that call's words tell, it is that one's as much as any other's.)
      const late = gone && q.dialog === null && !q.read && !c.dialog.text;
      if (fits === null || (gone && !blocks && !late && !(q.dialog === null ? fits >= 1 : c.dialog.text && this.still(q, c)))) return [];
      // (Of one that was answered and may still stand there only its very dialog, its top on the screen, is no guess. One seen only without its top was
      // seen with nothing that tells: this one does, unless it is a dialog of its tool on which its words are not found.)
      const known = q.dialog !== null && (q.dialog.text !== '' || q.unsure || !c.dialog.text || fits === 1);
      const doubt = blocks || late || (known ? !(this.still(q, c) && (!q.unsure || c.dialog.text)) && !hasAll(fits) : q.maybeAt !== null && this.boxAt > q.maybeAt && fits <= 1);
      return [{ q, gone, doubt, fits }];
    }).sort((a, b) => Number(a.gone) - Number(b.gone))
      // A dialog read from the screen is a hooked one's where that one's words stand there.
      .filter((o, _, all) => !o.q.read || !all.some((x) => !x.q.read && x.fits > 1));
    // (Not where the dialog is one of its own tool's that Fleet reads and that speaks against it.)
    const [lone, more] = this.asking, mine = lone && c.dialog.tool === lone.asked.tool && this.fits(lone, c) === null;
    const only = lone && !more && !lone.answered && !mine && (lone.dialog === null || this.still(lone, c)) && mayAskFor(c, { ...lone.asked, ...lone.given }) ? lone : null;
    this.again = this.askedAgain(c, now, open.length ? open.map((o) => o.q) : only ? [only] : []);
    const again = this.again && c.dialog.text !== ''; // (without its top it says too little to be taken from the one that waits: only a yes to that one waits)
    const q = again ? null : !open.length ? only : open.every((o) => !o.doubt && alike(o.q, open[0].q)) ? open[0].q : null;
    this.kept = again || (!q && open.some((o) => o.gone));
    if (q) this.seen(q, c);
    else if (open.some((o) => o.q.unsure)) for (const o of open) if (!o.gone && o.q.dialog === null) o.q.maybeAt = this.menuAt;
    return q;
  }

  /**
   * Whether this is the very dialog of one that is over, where it could be another call's too (`could`: one that waits, or that left and is kept in mind):
   * then the same call can be asked again, and until its hook came or no longer can, the dialog is not that other one's. (Where it could be no other's it is
   * read from the screen, as any whose hook has not come. One that stood there before that call was over is not its next one. Of a call whose dialog nobody
   * knew, it can be any that does not speak against it. And one whose top is off the screen can be that of every call that it does not speak against.)
   */
  private askedAgain(c: ScreenClass, now: number, could: Question[]): boolean {
    const its = (o: Question) => (!c.dialog.text ? this.fits(o, c) !== null : o.drawn ? this.still(o, c, o.drawn) : (this.fits(o, c) ?? 0) >= 1);
    return could.some((q) => !q.read) && now - this.dialogAt < HOOK_GIVEN_MS && this.past.some((o) => o.goneAt! <= this.dialogAt && its(o) && ![...this.waiting, ...could].some((q) => alike(q, o)));
  }

  /** How well this dialog says that it asks this. */
  private fits(q: Question, c: ScreenClass): number | null { return q.read ? 1 : q.dialog && retitled(q.dialog, c.dialog) ? null : asksFor(c, { ...q.asked, ...q.given }); }

  /** It is asked anew from now on: an answer that names it as it was asked before is none to the dialog that stands there. One that had left waits only since now. */
  private anew(q: Question, now: number): void {
    q.answered = q.keyedAt = null;
    q.boxSince = false;
    q.asked = { ...q.asked, seenAt: q.goneAt === null ? q.asked.seenAt ?? q.asked.at : undefined, at: new Date(now).toISOString() };
  }

  private leave(q: Question, now: number): void {
    q.goneAt = now;
    // Not remembered: one that was only read, and one that Fleet said no to, which has no call that ends. All else is, whatever a no took along: a call
    // that was not drawn can still be, by an agent that a no did not stop, and where its dialog comes, no other one that it could be is answered on it.
    if (q.read || (q.answered && !q.answered.yes)) this.finish(q, now);
    else if (q.answered) this.remember(q, now);
  }

  // ------------------------------------------------------------------ what may be typed
  /** How long an answer waits before it is looked at: a dialog that has only just come can be one whose hook is on its way, which can change whose it is. (A `no` is
   *  not waited for where nothing but the missing top puts that in doubt: it allows nothing, whichever call it goes to.) */
  settlesIn(now: number, no = false): number {
    return this.screen?.menu ? Math.max(0, this.dialogAt + (this.again && !(no && !this.screen.dialog.text) ? HOOK_GIVEN_MS : HOOK_MS) - now) : 0;
  }

  /** Why an answer must not be typed now, or null. `asked`: the question it was given to. `no`: it allows nothing, whatever keys came before it. */
  refusesAnswer(asked: Asked | undefined, now: number, no = false): string | null {
    const q = this.current;
    if (this.screen?.trusts) return TRUSTS; // no answer to a card is a yes to a folder, nor a no to it
    if (!q || this.screen?.box || this.screen?.over || (q.answered && now - q.answered.at < ANSWER_MS)) return NOTHING;
    if (asked && !sameQuestion(asked, q.asked)) return MOVED;
    if (!no && q.keyedAt !== null && now - q.keyedAt < ANSWER_MS) return KEYED;
    if (now - this.lostAt < REMEMBERED_MS) return LOST;
    if (this.screen?.menu && this.kept) return KEPT;
    if (no && asksToChoose(q.asked) && this.screen?.menu) {
      const its = this.partOf(q, this.screen);
      if (its === false) return WHICH; // another one can be drawn before its hook comes, and an Esc would dismiss that
      if (its && this.asking.length === 1 && this.screen.picks) return null; // (its next part has none of the words it was first seen with)
    }
    return (this.screen?.menu ? this.told && q === this.shown : this.asking.length === 1 && !this.screen?.dialog.noCall) ? null : WHICH;
  }

  /** The same for one that is typed now, having waited (`settlesIn`): a yes that would have to wait again, as what stands there came only meanwhile, is refused. */
  refusesTyping(asked: Asked | undefined, now: number, no = false): string | null {
    return this.refusesAnswer(asked, now, no) ?? (this.again && !no && this.settlesIn(now) > 0 ? KEPT : null);
  }

  /**
   * Keys were typed into its terminal, whoever's. Where they can answer a dialog, the question whose dialog stands there can be answered: until ANSWER_MS are
   * over nothing else is typed into it, and if its dialog stands there then, it is asked anew. Its card stays, as nobody knows what the keys did.
   * Where the screen as last read shows none, they are kept for the one that is read next: it can stand there already. True: they can answer one, so look again once those are over.
   */
  typed(data: string, now: number): boolean {
    if (!keysCanAnswer(data)) return false;
    const q = this.current;
    if (q && this.screen?.menu && this.told && q === this.shown) q.keyedAt = now;
    else this.strayAt = now;
    return true;
  }

  /** An answer was typed. */
  answer(yes: boolean, now: number): void {
    const q = this.current;
    if (!q) return;
    this.shown = q;
    const c = this.screen?.menu ? this.screen : null;
    q.answered = { at: now, yes, end: c?.dialog.end ?? q.dialog?.end ?? null };
    if (c) this.seen(q, c);
    // After a yes the turn goes on, whatever the screen shows of it, unless it ended beside the question. A no can end it with no hook at all.
    this.then = yes ? this.then ?? 'busy' : this.then === 'idle' ? 'idle' : null;
  }

  /** Why no words may be typed now, or null. A menu counts whatever the state: a turn can end beside it. */
  refusesPrompt(info: Pick<SessionInfo, 'state' | 'gate' | 'otherFolder' | 'pendingPermission'>): string | null {
    return promptRefusal(this.screen?.permission ? { state: 'awaiting-permission', pendingPermission: this.card } : info) ?? (this.screen?.trusts ? TRUSTS : this.screen?.menu || this.screen?.offer ? MENU_OPEN : this.screen?.usagePanel ? USAGE_OPEN : null);
  }
}
