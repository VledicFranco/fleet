// Screen classifier: the ONLY screen-text logic in Fleet (RFC §6.3), with box.ts beside it, which reads what stands in the prompt box,
// and website.ts, which judges what this read of the sandbox's question. It recognizes states that come
// before hooks fire (trust / onboarding / login gates) plus a few terminal states (limit, /usage
// panel, permission dialog fallback). Strings come from Claude Code 2.1.341 (spike fixtures); those of the plan and web
// dialogs are read out of the program (2.1.353).
import { KEYS, NETWORK, type GateKind } from '@fleet/protocol';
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
  /** The prompt box is drawn, also while it works: the only proof that nothing is asked. A question Fleet cannot read is not «no question». */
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
  /** What that menu asks to be allowed, where its words are known; of «tool» where neither they nor its title say of which; of NETWORK (`website`). */
  permission: { tool: string; summary: string; always?: string | null } | null;
  limit: string | null;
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
const close = (s: string): string => s.replace(/[\s│─━╌\p{Cc}\p{Cf}]+/gu, '');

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
  const first = menu ? place.findLastIndex((l, i) => i <= marked && /^[\s│❯]*1\.\s/.test(l)) : -1;
  const options: string[] = [];
  let under = Infinity, loose = false, torn = false; // `under`: where the number of the option above stands: what is set in less, or follows an empty line, is not its
  for (const l of first < 0 ? [] : place.slice(first)) {
    const o = OPTION.exec(l);
    if (Number(o?.[1]) === options.length + 1) { options.push(o![2].trim()); under = l.search(/\d/); torn ||= loose; }
    else if (!o && column(l) >= under) options.push(`${options.pop()} ${l.trim()}`);
    else { under = Infinity; loose ||= l.trim() !== ''; torn ||= !!o; }
  }

  // The question of a menu is the paragraph right above its first option, the lines a narrow screen broke it into joined. Never the first
  // sentence on the screen that reads like one: that can be somebody's, and the owner would be shown one thing and allow another.
  const head = place.slice(0, Math.max(first, 0)).map((l) => l.replace(/│/g, ' ').trim());
  while (head.at(-1) === '') head.pop();
  const asked = head.findLastIndex((l) => !l || /^[─━╌]/.test(l)) + 1, title = from ? head.findIndex((l) => l) : -1;
  if (NETWORK_TITLE.test(head[title] ?? '')) head[title] = head[title].replace(/\s+\d+ of \d+$/, ''); // («1 of 2»: how many wait, no part of the question)
  const framed = head.findIndex((l) => l.startsWith('╌')), own = title < 0 ? [] : head.slice(title + 1, framed < 0 ? asked : Math.min(framed, asked));
  const said = title < 0 ? [] : [...(title < asked ? [head[title]] : []), ...own, ...head.slice(asked)];
  const titled = title < 0 ? '' : head.slice(title).join(' '); // its title and what follows: a narrow screen breaks a title into lines too

  const more = options.find((o) => YES_AND_MORE.test(o));
  let permission: ScreenClass['permission'] = null, file = '', tool = TITLES.find(([t]) => t.test(titled))?.[1] ?? null;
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

  let limit: string | null = null;
  if (!usagePanel) {
    // A line of its own, as Claude Code draws it (after «⎿», a space and a no-break space): the same words in somebody's sentence,
    // wrapped to a line's start or not, are no notice.
    const lm = text.match(/^(?:[^\S\n]|⎿)*((?:You've hit your (?:[\w.-]+ ){1,4}limit|(?:(?:Claude|Fable|Opus|Sonnet|Haiku)(?: [\d.]+)? )?(?:usage|session|weekly|5-hour) limit reached)(?:[^\S\n]*[·∙|.][^\n]*)?)[^\S\n]*$/im);
    if (lm) limit = lm[1].trim();
  }

  // The last line that is not set in, a prompt that waits its turn left out: the spinner, as far as it goes on a narrow screen. At an answer's
  // own line, or at the one that says how long a turn took, it does not work.
  const above = drawn ? lines.slice(0, Math.max(start - 1, 0)) : lines;
  const spinner = above.slice(above.findLastIndex((l) => /^[^\s❯─━]/.test(l))).join('\n').split(/\n\s*(?:[⎿❯─━]|\n)/)[0];
  const busy = (/^[^\s\w⏺●❯─━]/.test(spinner) && INTERRUPT.test(spinner)) || (drawn && INTERRUPT.test(below.join('\n')));
  const box = drawn && !gate && !menu && !usagePanel;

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
    offer,
    quoted: mark >= 0 && (quoted || place.slice(0, marked).some(TALKS)),
    options,
    dialog: { text: from ? words : '', end: words, asks: question, tool, own, said, file, noCall },
    trusts,
    permission,
    limit,
    usagePanel,
  };
}

/**
 * Whether two looks show one dialog: the same words, or on one of them only its end, whose top was off the screen. That end has to have more on it
 * than the question, which most dialogs have in common.
 */
export function sameDialog(a: Dialog, b: Dialog): boolean {
  if (a.end === b.end) return true;
  const [long, short] = a.end.length > b.end.length ? [a, b] : [b, a];
  return !short.text && short.end.length > short.asks.length && long.end.endsWith(short.end);
}

/** Whether two looks, both with their top, show calls written out under other titles: one call's dialog keeps its title, however it is drawn. */
export function retitled(a: Dialog, b: Dialog): boolean {
  const head = (d: Dialog) => { const s = d.said.join(' '), i = s.search(/\(\s*M\s*C\s*P\s*\)\s*\(/); return i < 0 ? null : letters(s.slice(0, i)); };
  const x = a.text && head(a), y = b.text && head(b);
  return !!x && !!y && x !== y;
}

/** The tools that have a dialog of their own (TITLES); those that work on files; those that run a command. */
const OWN_DIALOG = /^(?:Bash|PowerShell|Write|WebFetch|ExitPlanMode)$|Edit$/, ON_FILES = /^Write$|Edit$/, SHELL = /^(?:Bash|PowerShell)$/;
/** Enough of a text's start to know it by where the rest of it is cut. */
const START = 12;
/** So much of a command that is the same makes it the same one, whatever is drawn of the rest. */
const ENOUGH = 200;
/** A command as it can stand in its dialog, set close: as it was given, or a commit's message in the place of the `$(cat <<'EOF' … )` around it. */
const written = (command: string): string[] => [command, command.replace(/"\$\(cat <<-?\s*(['"]?)(\w+)\1\n([\s\S]*?)(?:\n\s*\2\s*\)"|$)/g, '"$3"')].map(close);
/**
 * How many letters of a command or an address that does not stand there whole the lines under the title draw: as far as one of the two is cut, or of a long
 * one that is drawn otherwise further on the lines that are its own (what stands below them can begin alike). Null: it is another one, such as one that
 * goes on in the line this one ends in. Agents that work in one project begin their commands alike, so a start says nothing.
 */
function draws(own: string[], command: string): number | null {
  const lines = own.map(close).filter(Boolean);
  if (lines.length) lines[0] = lines[0].replace(/^\$/, '');
  const drawn = lines.join(''), given = command.indexOf('"$(cat <<'), message = given < 0 ? Infinity : close(command.slice(0, given)).length + 1;
  const counts = written(command).flatMap((words) => {
    let n = 0;
    while (n < words.length && words[n] === drawn[n]) n++;
    if (n === words.length) return [];
    if (words[n] === '…' || drawn[n] === '…') return [n >= START ? n : 0]; // (so short a start tells nothing, and nothing against it)
    let line = 0, read = 0;
    for (const l of lines) if ((read += l.length) <= n) line = read;
    return n >= Math.min(ENOUGH, message + START) || (n > message && drawn[n] === '"') ? [line] : [];
  });
  return counts.length ? Math.max(...counts) : null;
}
/** What a dialog shows of a path: all of it, or only its end. */
const endsOf = (path: string): string[] => path.split(/(?<=[\\/])/).map((_, i, all) => all.slice(i).join(''));

/** What a call was given: every text and number in it, and each name with its value as JSON (`args`). */
export interface Given { values?: readonly string[]; args?: ReadonlyArray<readonly [string, string]> }
/** A call that is asked about. */
export interface AskedCall extends Given { tool: string; summary: string }
/** A value it was given, as it was given; undefined: none, or one that the hook cut. */
const valueOf = (call: AskedCall, key: string): string | undefined => {
  const v = call.args?.find(([k]) => k === key)?.[1];
  try { const x: unknown = v === undefined ? undefined : JSON.parse(v); return typeof x === 'string' ? x : undefined; } catch { return undefined; }
};
/** What Claude Code draws under a shell command that was given no description (the tool's own description of the call). */
const UNDESCRIBED: Readonly<Record<string, string>> = { Bash: 'Run shell command', PowerShell: 'Run PowerShell command' };
/** Whether two calls do the same: the same tool and words, given the same, but for a shell command's description, which only labels it. */
export function sameCall(a: AskedCall, b: AskedCall): boolean {
  const does = (c: AskedCall) => JSON.stringify(SHELL.test(c.tool) ? (c.args ?? []).filter(([k]) => k !== 'description') : [c.values ?? [], c.args ?? []]);
  return a.tool === b.tool && a.summary === b.summary && does(a) === does(b);
}
/** What the call is about as it was given: the card's summary writes out what prints as nothing, and is cut. (A plan is known by all of it alone: `planIn`.) */
const subject = (call: AskedCall): string => ['file_path', 'command', 'url', 'path', 'pattern'].map((k) => valueOf(call, k)).find((v) => v !== undefined)
  ?? (call.tool === 'ExitPlanMode' ? JSON.stringify(call.args ?? []) : call.summary);

/**
 * How well the open dialog says that it asks for this call. Null: it speaks against that. 0: it cannot tell, because its top is off the screen, say. Above
 * 0: some of the call's words stand there. From 1 on it is a dialog of its own tool, or has its words, one more for each letter; a half more says that all
 * of them stand there (`hasAll`). From WRITTEN on the call is written out there. In the dialog of a tool that has its own, the words count as a whole and
 * right under the title alone: below stand a description and, in a frame, a file or a plan, which can quote any command; a plan is known by all of it there. Under a title that Fleet does not
 * know stands any other tool's call, or no call at all: such a dialog is never a command's only because nothing says whose it is.
 */
export function asksFor(c: Pick<ScreenClass, 'dialog'>, call: AskedCall): number | null {
  const { tool, own, said, file, end, asks } = c.dialog, it = subject(call), words = close(it);
  // (Claude Code's sign under it that it is cut, blank lines between or not, says that there is more to it; not where that line is the call's own description.)
  const described = plain(valueOf(call, 'description') ?? ''), mine = (l: string) => { const x = plain(l); return x !== '' && (described.startsWith(x) || (x.length > 1 && x.endsWith('…') && described.startsWith(x.slice(0, -1)))); };
  const ends = (s: string) => { let read = ''; return s === '' ? -1 : own.findIndex((l, i) => { const next = own.slice(i + 1).find((x) => close(x)) ?? ''; return ((read += close(l)) === s || read === `$${s}`) && !(CUT.test(close(next)) && !mine(next)); }); };
  const stand = (s: string) => ends(s) >= 0;
  if (c.dialog.noCall) return null;
  if (!tool && !said.length) return 0;
  if (!tool && !OWN_DIALOG.test(call.tool)) return byWords(said, call);
  if (tool && ON_FILES.test(tool)) {
    const path = (s: string) => s.replace(/\\+/g, '/'), named = path(close(file));
    const name = named.split('/').at(-1)!;
    if (!path(words).includes(name)) return null;
    // Its folder, where that stands under the title: every package has an index.ts.
    const shown = own.map((l) => path(close(l)).replace(/^(?:~|…|\.{1,2})(?:\/\.\.)*\//, '')).find((l) => l.endsWith(`/${name}`));
    if (ON_FILES.test(call.tool) && name && shown && !path(words).endsWith(shown)) return null;
    // A command that edits a file (sed -i) is shown as that edit. Of a file's path the dialog has the end, long or short.
    if (!ON_FILES.test(call.tool)) return tool === 'Edit' && call.tool === 'Bash' && named ? 0 : null;
    const end = endsOf(words).find((e) => stand(e) || path(e) === named);
    return end ? ALL + end.length : 1;
  }
  const whole = written(it).find(stand);
  // (Under a title that Fleet knows, another tool's call only where that one runs a command it was given, as Monitor does: never by a file, an address
  // or what an MCP tool was given.)
  if (whole && (!tool || tool === call.tool || (!call.tool.startsWith('mcp__') && valueOf(call, 'command') !== undefined))) {
    // Right under a shell command Claude Code draws the description it was given, or its own line where it was given none (as much of its start as is not
    // cut): a longer command's next line there speaks against it. A description is read across blank lines (a command's own last line break draws one,
    // and a description can hold some); Claude Code's explanation comes only after a blank line, so its own line is read up to that. Other tools draw their own line there,
    // such as a fetch's host, and where what a call was given is not known nothing tells.
    if (call.args && SHELL.test(call.tool)) {
      const given = plain(valueOf(call, 'description') ?? ''), rest = own.slice(ends(whole) + 1), blank = rest.findIndex((l) => !close(l));
      const under = plain((given ? rest : rest.slice(0, blank < 0 ? rest.length : blank)).join('')), about = (given || plain(UNDESCRIBED[call.tool] ?? '')).slice(0, START);
      // (Where Claude Code cut it at the end of its line, as much as it drew, a letter at least: a description can have '…' in it anywhere.)
      const first = plain(rest.find((l) => close(l)) ?? ''), cut = first.endsWith('…') ? first.length - 1 : 0;
      if ((given || under) && !(under.startsWith(about) || (cut > 0 && about.startsWith(first.slice(0, cut))))) return null;
    }
    return ALL + whole.length;
  }
  if (tool !== call.tool) return null;
  if (tool === 'ExitPlanMode') { const plan = planIn(end.slice(0, end.length - asks.length), call.args); return plan ? ALL + plan.length : 1; }
  if (!(SHELL.test(tool) ? own.some((l) => l) : tool === 'WebFetch' && own.some((l) => l.includes('://')))) return 1;
  const n = draws(own, it);
  return n === null ? null : 1 + n;
}
const ALL = 1.5, WRITTEN = 1_000_000;
/** The line with which Claude Code says that it cut a command, set close: '…', '… +3 lines', or more after that. No real screen of it is recorded, so any
 *  line that begins with '…' is taken for it: where it is not, a call is only not told from a longer one that begins alike. */
const CUT = /^…/;
/** All of the plan it was given, set close, where its letters stand in what is drawn of the dialog above its question; else ''. Of one longer than a screen the hook keeps only a start. */
function planIn(drawn: string, args: AskedCall['args']): string {
  const given = args?.find(([key]) => key === 'plan')?.[1];
  let plan = '';
  try { plan = given ? close(String(JSON.parse(given))) : ''; } catch { /* cut: it cannot stand there whole */ }
  return letters(plan) && letters(drawn).includes(letters(plan)) ? plan : ''; // (as markdown draws it: with no signs)
}
export const hasAll = (fits: number): boolean => fits > 1 && !Number.isInteger(fits);

/** Letters and digits alone, with one sign for all that stands between two of them: a value is the same quoted, escaped or not. */
const bare = (s: string): string => close(s).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join('|');
const letters = (s: string): string => bare(s).replaceAll('|', '');

/** Finds what stands in the lines as a whole, between two signs or line ends, on one line or on the several that a narrow screen broke it into. */
function finder(lines: string[]): (bared: string) => boolean {
  let text = '|';
  const ends = new Set<number>();
  for (const l of lines) {
    ends.add(text.length);
    const b = close(l).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '|');
    text += text.endsWith('|') && b.startsWith('|') ? b.slice(1) : b;
  }
  text += '|';
  return (s) => {
    for (let i = s ? text.indexOf(s) : -1; i >= 0; i = text.indexOf(s, i + 1)) {
      if ((ends.has(i) || text[i - 1] === '|') && (ends.has(i + s.length) || text[i + s.length] === '|')) return true;
    }
    return false;
  };
}
const PATH = /^(?:~|\.{0,2}[\\/]|[A-Za-z]:[\\/]).{0,1000}$/;

/** The server and the name of an MCP tool; of any other its name. */
const parts = (tool: string): string[] => /^mcp__(.+?)__(.+)$/.exec(tool)?.slice(1) ?? ['', tool];
/** Whether some of these, one right after the other, are this together: a whole, and never a part of a longer one. */
const together = (pieces: string[], whole: string): boolean => whole !== '' && pieces.some((_, i) => { let s = ''; return pieces.slice(i).some((p) => (s += p) === whole); });
/** Whether these lines name it, as one word or several. Of a server's own name Claude Code keeps in the tool's name only what is a letter or a digit in English. */
const names = (said: string[], name: string): boolean => together(said.join(' ').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean), name.toLowerCase().replace(/[^a-z0-9]/g, ''));
/** A call written out, as the dialogs of most tools begin: `Web Search("query")`, `server - tool (MCP)(key: "value")`. In a sentence a space stands before the bracket. */
const CALL = /\(MCP\)\(|[\p{L}\p{N}_]\((?!s\))/u;
/**
 * Whether a dialog that `asksFor` finds nothing in can still be this call's, where no other one is asked: Claude Code may draw it in a way that Fleet does
 * not know. Only where it says so: the command, the file, the address, the server or the tool's own name stands there as a whole, and not as a part of a
 * word («ls» in «Pays the bills»). And never where it speaks for something else: another tool's title, what no call asks, a call written out.
 */
export function mayAskFor(c: Pick<ScreenClass, 'dialog'>, call: AskedCall): boolean {
  const { tool } = call, summary = subject(call), { said } = c.dialog, words = close(summary), [server, name] = parts(tool);
  // (A command can look like a call itself.)
  const lines = said.map(close), others = SHELL.test(tool) ? said.filter((_, i) => !words.includes(lines[i].replace(/^\$/, ''))) : said;
  if ((c.dialog.tool && c.dialog.tool !== tool) || c.dialog.noCall || CALL.test(others.join('\n'))) return false;
  const pieces = (sign: RegExp, s = said.join(' ')) => s.split(sign).filter(Boolean);
  if (server) return names(said, server);
  if (others.join('').includes('(MCP)')) return false;
  if (ON_FILES.test(tool)) { const sign = /[\s\\/"'`(),:?]+/; return together(pieces(sign), pieces(sign, summary.split(/[\\/]/).at(-1)!).join('')); }
  if (tool === 'WebFetch') return together(pieces(/\s+/), words);
  return OWN_DIALOG.test(tool) ? together(lines, words) || together(lines, `$${words}`) : names(said, name);
}

/** A text as it is compared: without spaces, quotes and the sign that escapes one. */
const plain = (s: string): string => close(s).replace(/["'\\]/g, '');
/**
 * How well a call of an MCP server's tool is the one that is written out there, `server - title (MCP)(key: "value", other: 7)`: with just the names and
 * values this one was given, in their order, each whole or as far as «…» cuts it, the value or the rest of the line. Undefined: no call of its server is
 * written out. Null: another one is. 0: a call given nothing under a title that is not its name.
 */
function writtenOut(said: string[], tool: string, args: NonNullable<AskedCall['args']>): number | null | undefined {
  const drawn = plain(said.join('')), start = drawn.indexOf('(MCP)('), title = said.join(' ').split(/\(\s*M\s*C\s*P\s*\)\s*\(/)[0], [server, name] = parts(tool);
  if (start < 0 || !server || (!names([title], server) && /[a-z0-9]/i.test(server))) return undefined;
  let at = start + '(MCP)('.length, cut = false;
  for (const [i, [key, value]] of args.entries()) {
    const want = `${i ? ',' : ''}${plain(key)}:${plain(value)}`;
    let n = 0;
    while (n < want.length && drawn[at + n] === want[n]) n++;
    at += n;
    // Claude Code's sign that it cut there; a value can end in one of its own. After a cut the rest of the line can be gone, the names after it too.
    const sign = drawn[at] === '…' ? (at++, true) : n > 0 && n < want.length && drawn[at - 1] === '…';
    if (n < want.length && !sign) return null;
    if (sign) { cut = true; if (drawn[at] === ')') break; }
  }
  if (drawn[at] !== ')') return null;
  // Under a title that is not its name all of it is never there: another tool of the server can have been given the same, or nothing too.
  if (!titled(title, server, name)) return args.length ? WRITTEN : 0;
  return WRITTEN + (cut ? 1 : ALL);
}
/** Whether the title is the tool's name, after its server's or with it: never only its end («Remove customer» is not `customer`). */
function titled(title: string, server: string, name: string): boolean {
  const words = title.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean), s = letters(server), n = letters(name);
  // The words that end it and are its name; then its server's, right before those or as their start.
  let at = words.length, tail = '', head = '', lead = '';
  while (at > 0 && tail.length < n.length) tail = words[--at] + tail;
  if (!s || !n || tail !== n) return false;
  for (let k = at; k > 0 && head.length < s.length;) head = words[--k] + head;
  for (let i = at; i < words.length && lead.length < s.length;) lead += words[i++];
  return head === s || lead === s;
}

/**
 * The same for a tool whose dialog Fleet knows only by the words in it: `server - tool (MCP)(key: "value")`, `Web Search("query")`. Every value that
 * stands there speaks for the call, and so does its name beside one; with none there it is another call's, of the same tool or not, and so it is where
 * the dialog of an MCP tool does not name its server.
 */
function byWords(said: string[], { tool, summary, values = [], args }: AskedCall): number | null {
  const out = args && writtenOut(said, tool, args);
  if (out !== undefined) return out;
  const all = close(said.join('')), has = finder(said), size = (v: string) => letters(v).length;
  const stands = (v: string) => has(bare(v)) || has(bare(JSON.stringify(v)));
  /** Only its start is drawn, up to the sign that says so. */
  const cut = (v: string) => all.split('…').slice(0, -1).some((s) => { const i = s.lastIndexOf(v.slice(0, START)); return i >= 0 && v.startsWith(s.slice(i)); });
  const [server, name] = parts(tool), given = [...new Set(values)].filter(size);
  const named = has(bare(name)) || has(letters(name)), hosted = server !== '' && (names(said, server) || !/[a-z0-9]/i.test(server));
  // It was given nothing, and something stands there that another call was given; or the other way round.
  if ((summary ? /\(MCP\)\(\)/ : /\(MCP\)\([^)]/).test(all)) return null;
  // The sign of an MCP tool, which a value in quotes can have in it too.
  const signed = given.reduce((s, v) => s.replaceAll(close(JSON.stringify(v)), ''), all).includes('(MCP)');
  if (!hosted && (signed || (server && !named))) return null;
  // Not all of it, whatever stands there, where a call is written out and is not this one, or where it was given nothing to look for (a yes or a no, «.»).
  let there = 0, whole = (named || !server) && (given.length > 0 || !summary) && !(args && all.includes('(MCP)('));
  for (const v of given) {
    const end = (PATH.test(v) ? endsOf(v) : [v]).find(stands);
    if (end !== v) whole = false;
    there += end ? size(end) : cut(close(JSON.stringify(v).slice(1, -1))) ? START : 0;
  }
  // Without a value nothing but its name can tell, and that can be drawn as a title of the server's own.
  if (!there && (given.length || !named)) return !given.length && hosted ? 0 : null;
  if (named) there += size(name);
  return whole ? ALL + there : there / (there + 1);
}

/** The yes that allows this call and no more, and the one that allows what comes after it too, by the words of the program's options (2.1.353). */
const YES = /^Yes(?:$|, (?:manually approve|enter plan mode|run it)\b)/;
const YES_AND_MORE = /^Yes\b(?!, clear context).*(?:don['’]t ask again|\ballow\b|accept edits|auto mode)/;

/**
 * The key that gives an answer to the open menu, by the words of its options and never by their place: a plan's first yes turns auto mode on.
 * 1: yes, to this and no more. 2: yes, and to more. 3: no, or Esc where the menu has none. Null: it has no such yes.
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
