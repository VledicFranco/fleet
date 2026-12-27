// Screen classifier: the ONLY screen-text logic in Fleet (RFC §6.3), with box.ts beside it, which reads what stands in the prompt box,
// asks-for.ts, which tells which call the dialog read here asks for, website.ts, which judges what is read here of the sandbox's question, and limit.ts,
// which reads the limit notice. It recognizes states that come before hooks fire (trust / onboarding / login gates) plus a few terminal states (limit, /usage
// panel, permission dialog fallback). Strings come from Claude Code 2.1.341 (spike fixtures); those of the plan and web
// dialogs are read out of the program (2.1.353).
import { KEYS, NETWORK, type GateKind } from '@fleet/protocol';
import { limitNotice } from './limit.ts';
import { website, type Asks } from './website.ts';

/**
 * Which dialog this is. «text»: all above the options, set close, where its top is seen; «end»: as much of that as is on the screen (of the sandbox's both
 * with the option that stops the asking), and «asks» its last paragraph, the question. «tool»: whose it is, where its question or title is one of a tool's own.
 * «own»: the lines under its title, above what it frames (a plan, a file's content: somebody's words) and above its question; «said»: the title, those and the
 * question. «file»: the one its question names. «noCall»: no call asks it, but the sandbox by itself.
 */
export interface Dialog { text: string; end: string; asks: string; tool: string | null; own: string[]; said: string[]; file: string; noCall: boolean }

export interface ScreenClass {
  gate: GateKind | null;
  /** The prompt box is drawn, also while it works, and nothing of Claude Code's own stands `over` it: the only proof that nothing is asked. A question Fleet cannot read is not «no question». */
  box: boolean;
  /** The prompt box is drawn in shell mode, «!» in the place of its mark: whatever is sent there runs as a shell command. */
  shell: boolean;
  /** The spinner above the box, or the line under it, says that it works. The same words in the conversation say nothing. */
  busy: boolean;
  /** A menu stands open in the place of the box: an option that is marked and numbered, as Claude Code draws every question, whatever its words. */
  menu: boolean;
  /**
   * A question stands open in the place of the box whose options bear no number (then no `menu`): a mark, and «enter to confirm» at the screen's foot, as 2.1.353 draws a start's
   * question whether to trust its folder and the one about an API key. An Enter takes what is marked. A question without that line, such as a picker with a search box, is not told.
   */
  offer: boolean;
  /**
   * A question of Claude Code's own stands right over the prompt box, which is drawn with it (then an `offer` and no `box`, nor any `menu`: its options are nobody's to pick from here), as 2.1.358
   * asked once a turn had ended. What a key or a prompt does there was not tried. One whose top rule is above the screen is not told from the conversation, and is none.
   */
  over: boolean;
  /**
   * The marked option can be the conversation's: a line of it stands below (then no `menu` and no `offer`), or above with no rule of a dialog's between, as where the whole
   * conversation is shown (ctrl+o, never recorded). Nothing is typed at one of those either, but nobody is told of it: a worker can have written it.
   */
  quoted: boolean;
  /** The menu's options without their numbers, the first one first, each with the lines set in under it: a narrow screen breaks it into some. */
  options: string[];
  dialog: Dialog;
  /**
   * What stands in the place of the box asks for a yes to trusting a folder: a start's question (`gate` too), or one that `/cd` or `/add-dir` opens, or
   * one about a repository. The words of those are read out of the program (2.1.355, 2.1.357), never seen drawn, and they may number no option (then no `menu`).
   */
  trusts: boolean;
  /** That menu is a question of Claude's own, whose options are its answers: by the box or the tabs before its title, or by an option that only such a question has. */
  picks: boolean;
  /** It is one with several parts: a row of tabs is its title, whichever part stands there. */
  tabs: boolean;
  /** The title over that menu is one that Claude Code's permissions have. */
  titled: boolean;
  /** What that menu asks to be allowed, where its words are known; of «tool» where neither they nor its title say of which; of NETWORK (`website`). */
  permission: { tool: string; summary: string; always?: string | null } | null;
  /** The last limit notice on it, as the same words at any width (limit.ts). */
  limit: string | null;
  /** That notice stands under the last prompt of the conversation, so it is of the turn that one began, or of a later one. Above it stands one that the session went on after. */
  limitUnderPrompt: boolean;
  usagePanel: boolean;
}

export const RULE = /^\s*[─━]{10,}/;
/** The rule above the prompt box: the session's name stands in it, which on a phone leaves little of the rule. */
export const TOP = /^\s*[─━]/;
export const MARK = /^[\s│]*❯/, SHELL_MARK = /^[\s│]*!/;
const OPTION = /^[\s│❯]*(\d+)\.\s+(.*)/;
const MARKED = /^[\s│]*❯\s*\d+\.\s/;
const INTERRUPT = /esc\s+to\s+interrupt/i;
/** A line that begins one of the conversation's own: an answer, a call, a spinner. */
const TALKS = (l: string): boolean => /^[⏺●✻]/.test(l);
/** The line under a question's options, wherever a narrow screen breaks it. */
const CONFIRM = /(?:^|·)\s*enter\s+to\s+confirm\b/im;
export const column = (l: string): number => l.search(/\S/);
const ASKS = /.*((?:Do you want to (create|make this edit to|edit|overwrite|proceed|run|allow Claude to fetch|allow|fetch)|Would you like to proceed)\b.*\?)/;

/** The titles of the dialogs that only one tool has. */
const TITLES: ReadonlyArray<readonly [RegExp, string]> = [[/^Bash command\b/, 'Bash'], [/^PowerShell command\b/, 'PowerShell'], [/^(?:Create|Overwrite) file\b/, 'Write'], [/^Edit (?:file|notebook)\b/, 'Edit'], [/^Fetch\b/, 'WebFetch'], [/^(?:Ready to code|Exit plan mode)\b/, 'ExitPlanMode'], [/^Run a dynamic workflow\b/, 'Workflow']];

/** Without spaces, frames and what prints as nothing: the same words on a screen of any width. */
export const close = (s: string): string => s.replace(/[\s│─━╌\p{Cc}\p{Cf}]+/gu, '');

/**
 * How many lines a tip of Claude Code's own takes under the title of a command («Tip: auto mode handles these prompts for you…», 2.1.271). It stands
 * as far in as the title, right under it, and an empty line follows; the command stands further in, after an empty line, whatever its words are.
 */
function tipUnder(place: string[], head: string[], title: number): number {
  if (!/^Bash command\b/.test(head[title]) || !/^Tip: /.test(head[title + 1] ?? '')) return 0;
  const blank = head.indexOf('', title);
  return blank > 0 && place.slice(title, blank).every((l) => column(l) === column(place[title])) ? blank - title - 1 : 0;
}

/**
 * Whether a question stands in these lines, those above the rule that opens the prompt box. By its shape and never by its words, so one of another shape is not told: from a rule at the screen's very edge, as wide as the one that closes
 * the box, down to the box all is set in: a title, two or more options that count from 1 under each other, with no mark but on one of them, and «enter to confirm» as its last paragraph.
 * An answer, a prompt and what a tool printed can hold all of that but the rule: Claude Code sets their every line in, or draws its own sign before it.
 */
function asksOver(lines: readonly string[], closing: string): boolean {
  const from = lines.findLastIndex((l) => column(l) === 0), block = lines.slice(from + 1);
  if (from < 0 || lines[from].trimEnd() !== closing.trimEnd()) return false;
  const title = block.findIndex((l) => l.trim()), first = block.findLastIndex((l) => /^[\s❯]*1\.\s/.test(l));
  if (first <= title || !CONFIRM.test(block.join('\n').trimEnd().split(/\n\s*\n/).at(-1)!)) return false;
  const at = (l: string): number => l.search(/\d/), options = block.slice(first).filter((l) => OPTION.test(l) && at(l) === at(block[first]));
  return options.length > 1 && options.every((l, i) => Number(OPTION.exec(l)![1]) === i + 1) && block.every((l) => !MARK.test(l) || options.includes(l)) && block.filter((l) => MARK.test(l)).length < 2;
}

/** The lines of the trust screen, of older releases too. Two of them make it one: a phone may show only its top or its end. */
const TRUST = [/^[\s│]*Accessing workspace:/m, /Quick safety check:/, /Do you trust the files in this folder/, /Yes, I trust this folder/, /^[\s│❯]*(?:\d\.\s*)?No, exit\b/m];
/** An option of a yes-or-no question, marked, numbered or not; and whether words ask to trust a folder («No, stay put»: the no of `/cd`), not another thing. */
const YES_NO = /^[\s│]*❯\s*(?:\d+\.\s*)?(?:Yes|No)\b/;
const aboutTrust = (s: string): boolean => /\bNo,\s+stay\s+put\b/.test(s) || (/\btrust/i.test(s) && /\b(?:folder|director(?:y|ies)|workspace|repositor(?:y|ies))\b/i.test(s));
/**
 * The titles of the other permissions (any tool's, a skill's, a file read, a Monitor's, the sandbox's own): what stands under them is what a call was given, or a skill says of
 * itself, not Claude Code's own words. In 2.1.112's published source every tool's permission has one of these titles or of TITLES, but «Enter plan mode?», where nobody else has words.
 */
const ANYONES = /^(?:Tool use|Use skill|Read file|Monitor|Network request outside of sandbox)\b/;
/** What stands before the title of a question of Claude's own (a box for each of its parts, an arrow where it has several), and the options that Claude Code adds to its answers, or draws before them where several can be taken. */
const PARTS = /^(?:[←☐☒☑✔✓]\s*)+\S/u, ITS_OPTION = /^(?:\[[ x✔✓]?\]|Type something\b|Chat about this\b|Submit answers\b)/iu;
/** The sandbox's question, its title set close, and as far as a narrow terminal leaves that on one line. */
const CONNECTION = 'Do you want to allow this connection?', SANDBOX = 'Networkrequestoutsideofsandbox', NETWORK_TITLE = /^Network\b/;
/** What the frame of the sandbox's question holds, of the lines `above` that on a terminal `wide`, as one line, for `website` to judge. */
function inFrame(above: readonly string[], wide: number): Pick<Asks, 'frame' | 'framed' | 'whole'> {
  const rules = above.flatMap((l, i) => (/^\s*╌/.test(l) ? [i] : [])), framed = rules.length > 1, lines = above.slice(framed ? rules[0] + 1 : 0, rules.at(-1) ?? 0);
  // (A line that ends before the terminal does, but for a margin, was not broken inside a name: what stands under it is something else.)
  const whole = lines.every((l, i) => i === lines.length - 1 || l.trimEnd().length >= wide - 4 || /^\s*Host:\s*$/.test(l));
  return { frame: lines.map((l) => l.replace(/^ +| +$/g, '')).join(''), framed, whole };
}
/** What of these lines Claude Code can have said itself: not a call written out (`Search(pattern: …)`, down to the next blank line), nor a path, which holds the words of whoever named it. */
const itsOwn = (lines: readonly string[]): string => lines.map((l) => l.trim()).join('\n').replace(/^[\p{L}\p{N}_]+\((?:.+\n)*.*/gmu, '').replace(/\S*[\\/]\S*/g, '');

export function classifyScreen(text: string): ScreenClass {
  const lines = text.split('\n');
  // The prompt box: «❯» under a rule, and what is typed, set in, down to the rule that closes it, the last one on the screen. Any other
  // line between the two, or a mark or an option below the last one: then that rule is a dialog's, and the box is one that the conversation quotes.
  const end = lines.findLastIndex((l) => RULE.test(l)), below = lines.slice(end + 1), edge = column(lines[end] ?? '');
  const start = lines.findLastIndex((l, i) => i < end && l.trim() !== '' && column(l) <= edge), prompt = MARK.test(lines[start] ?? '');
  // What is typed can be taller than the screen. Then all above the closing rule is typed, and the footer under it tells it from a dialog's text.
  const footer = below.filter((l) => l.trim());
  const cut = (start < 0 ? lines.slice(0, end).some((l) => l.trim()) : prompt && start === 0) && footer.length > 0 && footer.every((l) => column(l) > edge + 1);
  const drawn = end >= 0 && !below.some((l) => MARK.test(l) || OPTION.test(l)) && (cut || (prompt && TOP.test(lines[start - 1] ?? '')));
  const shell = !drawn && SHELL_MARK.test(lines[start] ?? '') && TOP.test(lines[start - 1] ?? '') && !below.some((l) => MARK.test(l) || OPTION.test(l));
  // Claude Code asks in the place of the box, never beside it: while the box is drawn, the words of a question are somebody's, in
  // the conversation or being typed. Where it is not, the last «❯» is the mark, and the rule above it is where the dialog begins.
  const mark = drawn ? -1 : lines.findLastIndex((l) => MARK.test(l));
  // (A rule at the screen's very edge: one that is set in is part of what is asked, and what stands under it would pass for a title.)
  const from = drawn ? end + 1 : lines.slice(0, Math.max(mark, 0)).findLastIndex((l) => /^[─━]{10,}/.test(l)) + 1;
  const place = lines.slice(from), asks = place.join('\n');
  const usagePanel = /Current week \(all models\)/.test(asks) && /esc to close|to switch/.test(asks);

  // Where the conversation goes on below the mark, it is the conversation's: a prompt that was a numbered list, above a box that is not recognised.
  const marked = mark - from, quoted = place.slice(Math.max(marked, 0)).some(TALKS);
  const menu = MARKED.test(place[marked] ?? '') && !quoted;
  const offer = mark >= 0 && !menu && !quoted && CONFIRM.test(place.slice(marked + 1).join('\n').trimEnd().split(/\n\s*\n/).at(-1)!);
  let first = menu ? place.findLastIndex((l, i) => i <= marked && /^[\s│❯]*1\.\s/.test(l)) : -1;
  // An option can hold the name of a folder, which whoever made it chose: broken into lines, such a name can look like options, or a whole menu. Then it stands
  // under the first letter of its option, three further in than the numbers, and the list begins at the first option above it. (What stands less far
  // out is no such text: the question, which can hold a list of its own. Nor are they the options where no mark has room before the number.)
  const numbered = (l: string): number => l.search(/\d/), frame = place.findLastIndex((l, i) => i < first && /^\s{0,2}╌/.test(l));
  for (let i = first - 1; i > frame; i--) if (/^[\s│❯]*1\.\s/.test(place[i]) && numbered(place[i]) > 1 && numbered(place[i]) + 3 <= column(place[first])) first = i;
  const at = first < 0 ? -1 : numbered(place[first]);
  const options: string[] = [];
  let under = Infinity, loose = false, torn = false; // `under`: where the number of the option above stands: what is set in less, or follows an empty line, is not its
  for (const l of first < 0 ? [] : place.slice(first)) {
    const o = OPTION.exec(l);
    if (Number(o?.[1]) === options.length + 1 && numbered(l) === at) { options.push(o![2].trim()); under = at; torn ||= loose; }
    else if (column(l) >= under && (!o || numbered(l) > at)) { options.push(`${options.pop()} ${l.trim()}`); }
    else { under = Infinity; loose ||= l.trim() !== ''; torn ||= !!o; }
  }

  // The question of a menu is the paragraph right above its first option, the lines a narrow screen broke it into joined. Never the first
  // sentence on the screen that reads like one: that can be somebody's, and the owner would be shown one thing and allow another.
  const head = place.slice(0, Math.max(first, 0)).map((l) => l.replace(/│/g, ' ').trim());
  while (head.at(-1) === '') head.pop();
  const asked = head.findLastIndex((l) => !l || /^[─━╌]/.test(l)) + 1, title = from ? head.findIndex((l) => l) : -1;
  if (NETWORK_TITLE.test(head[title] ?? '')) head[title] = head[title].replace(/\s+\d+ of \d+$/, ''); // («1 of 2»: how many wait, no part of the question)
  const framed = head.findIndex((l) => l.startsWith('╌')), own = title < 0 ? [] : head.slice(title + 1 + tipUnder(place, head, title), framed < 0 ? asked : Math.min(framed, asked));
  const said = title < 0 ? [] : [...(title < asked ? [head[title]] : []), ...own, ...head.slice(asked)];
  const titled = title < 0 ? '' : head.slice(title).join(' '); // its title and what follows: a narrow screen breaks a title into lines too

  const picks = menu && (PARTS.test(head[title] ?? '') || options.some((o) => ITS_OPTION.test(o)));
  const more = options.find((o) => YES_AND_MORE.test(o));
  let permission: ScreenClass['permission'] = null, file = '', tool = TITLES.find(([t]) => t.test(titled))?.[1] ?? null;
  const known = tool !== null || ANYONES.test(titled);
  // Claude Code's own words in it ask to trust a folder: then its last line, which can be that folder's name, asks for no permission. (Under the title of a
  // permission none are: what is written there is the call's.)
  const asksYesNo = !quoted && !tool && !ANYONES.test(titled) && YES_NO.test(place[marked] ?? '');
  const ofTrust = asksYesNo && title >= 0 && aboutTrust(itsOwn(head.slice(title, framed < 0 ? undefined : framed)));
  const pm = !ofTrust && /^Yes\b/.test(options[0] ?? '') ? head.slice(asked).join(' ').match(ASKS) : null;
  if (pm) {
    const verb = pm[2] ?? 'plan';
    tool = verb === 'plan' ? 'ExitPlanMode' : verb === 'create' || verb === 'overwrite' ? 'Write' : verb.startsWith('make') || verb === 'edit' ? 'Edit' : verb.endsWith('fetch') ? 'WebFetch' : tool;
    permission = { tool: tool ?? 'tool', summary: pm[1] };
    const wide = Math.max(0, ...lines.filter((l) => /^\s*[─━╌]{10,}/.test(l)).map((l) => l.trimEnd().length)) || Infinity;
    if (pm[1] === CONNECTION && (title < 0 || NETWORK_TITLE.test(titled))) permission = { tool: NETWORK, ...website({ ...inFrame(place.slice(0, asked), wide), option: more, torn }) };
    file = /(?:create|overwrite|edit(?: to)?) (.+)\?$/.exec(pm[1])?.[1] ?? '';
  }

  // Above a permission dialog the words of a gate are quoted: the two never stand together. (Onboarding is not known by its
  // «Let's get started.», which anybody says, and its other line is longer than a phone is wide.)
  let gate: GateKind | null = null;
  if (!permission) {
    if (TRUST.filter((r) => r.test(asks)).length > 1) gate = 'trust';
    else if (/Select login method:|Paste code here if prompted|Browse to the following URL to sign in|Login successful\. Press Enter/.test(asks)) gate = 'login';
    else if (/Choose the text style/.test(asks)) gate = 'onboarding';
  }

  const trusts = gate === 'trust' || (!permission && asksYesNo && aboutTrust(itsOwn(place)));

  const limit = usagePanel ? null : limitNotice(text);

  // The last line that is not set in, a prompt that waits its turn left out: the spinner, as far as it goes on a narrow screen. At an answer's
  // own line, or at the one that says how long a turn took, it does not work.
  const above = drawn ? lines.slice(0, Math.max(start - 1, 0)) : lines;
  const spinner = above.slice(above.findLastIndex((l) => /^[^\s❯─━]/.test(l))).join('\n').split(/\n\s*(?:[⎿❯─━]|\n)/)[0];
  const limitUnderPrompt = limit !== null && limitNotice(lines.slice(Math.max(above.findLastIndex((l) => /^❯\s*\S/.test(l)), 0)).join('\n')) !== null;
  const busy = (/^[^\s\w⏺●❯─━]/.test(spinner) && INTERRUPT.test(spinner)) || (drawn && INTERRUPT.test(below.join('\n')));
  const over = drawn && asksOver(lines.slice(0, Math.max(start - 1, 0)), lines[end]);
  const box = drawn && !over && !gate && !menu && !usagePanel;

  // By its title, by as much of its question as there is, or, on a screen too short for that, by its last line, which no call's dialog was seen with (2.1.341).
  const question = close(head.slice(asked).join('')), short = !drawn && !head.length && close(lines.slice(-8).join('')).endsWith('entertoconfirm·esctocancel');
  const words = close(head.join('') + (((short || permission?.tool === NETWORK) && more) || ''));
  const noCall = short || (from > 0 && words.startsWith(SANDBOX)) || (/connection\?$/.test(question) && close(CONNECTION).endsWith(question));
  return {
    gate,
    box,
    shell,
    busy,
    menu,
    offer: offer || over,
    over,
    quoted: mark >= 0 && (quoted || place.slice(0, marked).some(TALKS)),
    // The top of the dialog is above the screen and what is there is not one list: which of them is real, nobody can say.
    options: torn && !from ? [] : options,
    dialog: { text: from ? words : '', end: words, asks: question, tool, own, said, file, noCall },
    trusts,
    picks,
    tabs: menu && (head[title] ?? '').startsWith('←'),
    titled: known,
    permission,
    limit,
    limitUnderPrompt,
    usagePanel,
  };
}

/** The yes that allows this call and no more, and the one that allows what comes after it too, by the words of the program's options (2.1.353). */
const YES = /^Yes(?:$|, (?:manually approve|enter plan mode|run it)\b)/;
const YES_AND_MORE = /^Yes\b(?!, clear context|, and switch to auto mode).*(?:don['’]t ask again|\ballow\b|accept edits|auto mode)/;

/**
 * The key that gives an answer to the open menu, by the words of its options and never by their place: a plan's first yes turns auto mode on.
 * 1: yes, to this and no more. 2: yes, and to more, but in no dialog «Yes, and switch to auto mode», which is for all that comes after and which the card does not say.
 * 3: no, or Esc where the menu has none. Null: it has no such yes.
 */
export function answerKey(choice: number, options: readonly string[]): string | null {
  const says = [YES, YES_AND_MORE, /^No\b/][choice - 1], at = options.findIndex((o) => says?.test(o));
  return at >= 0 ? String(at + 1) : choice === 3 ? KEYS.esc : null;
}

export interface ParsedUsage { sessionPct: number | null; sessionResetsText: string | null; weekPct: number | null; weekResetsText: string | null }

/** Parses the `/usage` panel (RFC S-11). Returns null when the panel isn't fully rendered yet. */
export function parseUsagePanel(text: string): ParsedUsage | null {
  if (!/Current week \(all models\)/.test(text)) return null;
  const grab = (label: RegExp): { pct: number | null; resets: string | null } => {
    const lines = text.split('\n');
    const idx = lines.findIndex((l) => label.test(l));
    if (idx < 0) return { pct: null, resets: null };
    let pct: number | null = null;
    let resets: string | null = null;
    for (let i = idx + 1; i < Math.min(lines.length, idx + 5); i++) {
      const m = lines[i].match(/(\d{1,3})%\s*used/);
      if (m && pct === null) pct = Number(m[1]);
      const r = lines[i].match(/Resets\s+(.+?)\s*$/);
      if (r && resets === null) resets = r[1].trim();
      if (i > idx + 1 && /^\s*(Current|What's|Usage credits|Session)\b/.test(lines[i])) break;
    }
    return { pct, resets };
  };
  const week = grab(/^\s*Current week \(all models\)/);
  if (week.pct === null) return null;
  const sess = grab(/^\s*Current session\s*$/);
  return { sessionPct: sess.pct, sessionResetsText: sess.resets, weekPct: week.pct, weekResetsText: week.resets };
}
