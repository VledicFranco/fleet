// Whose question the open dialog is: which call it asks for, and how well it says so, and whether two looks show one dialog. classify.ts reads the dialog
// off the screen; this compares what was read with what the hooks told of the calls.
import { close, type Dialog, type ScreenClass } from './classify.ts';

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
