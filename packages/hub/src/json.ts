// A JSON text read with the line each part of it is on, so that a file the owner wrote can be refused with its line named.
// JSON.parse says no line for some mistakes and, of a key written twice, silently keeps the last one (ADR-021). The
// grammar is JSON's own, with no comments and no trailing commas, and JSON.parse still reads the values. Read so are the
// owner's domains (domains/) and their schedules and weather (time-place/).

/** Something wrong at a line. */
export interface Problem { line: number; what: string }

/** The text is no JSON from this line on: nothing after it was read. */
export class NotJson extends Error { constructor(readonly line: number, what: string) { super(what); } }

export interface ReadJson {
  value: unknown;
  /** Keys an object has twice (the value keeps the last, as JSON.parse does). */
  twice: Problem[];
  /** The line of what `path` leads to: its key's, or of the nearest thing around it that is there. */
  lineOf(path: ReadonlyArray<string | number>): number;
}

const NUMBER_OR_WORD = /(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/y;
const id = (path: ReadonlyArray<string | number>) => JSON.stringify(path);

export function readJson(text: string): ReadJson {
  const end = text.trimEnd().length; // a text cut short is wrong where it ends, not after its last empty lines
  const lineAt = (i: number) => text.slice(0, Math.min(i, end)).split('\n').length;
  const lines = new Map<string, number>();
  const twice: Problem[] = [];
  let i = 0;
  const bad = (what: string, at = i): never => { throw new NotJson(lineAt(at), at >= end ? `the file ends here, and ${what}` : what); };
  const space = () => { while (i < text.length && ' \t\r\n'.includes(text[i])) i++; };
  const string = (): string => {
    const from = i++;
    while (text[i] !== '"') {
      if (i >= text.length || text[i] === '\n') bad(`a text in quotes is not closed on its line${text.slice(from, i).includes('\\"') ? ' (a \\ before its last " is written \\\\)' : ''}`, from);
      i += text[i] === '\\' ? 2 : 1;
    }
    i++;
    try { return JSON.parse(text.slice(from, i)) as string; } catch {
      return bad(text.slice(from, i).includes('\t') ? 'a tab inside quotes is written \\t' : 'a \\ inside quotes is written \\\\', from);
    }
  };
  /** What stands between an opening bracket and `close`, with a comma between every two. */
  const each = (close: string, one: (n: number) => void) => {
    i++;
    space();
    if (text[i] === close) { i++; return; }
    for (let n = 0; ; n++) {
      space();
      one(n);
      space();
      if (text[i] === close) { i++; return; }
      if (text[i] !== ',') bad(`a , or a ${close} is missing`);
      i++;
    }
  };
  const value = (path: Array<string | number>, line = lineAt(i)) => {
    lines.set(id(path), line);
    if (text[i] === '{') {
      const seen = new Set<string>();
      each('}', () => {
        if (text[i] !== '"') bad('a key in quotes is missing');
        const at = lineAt(i);
        const key = string();
        if (seen.has(key)) twice.push({ line: at, what: `${key} is written twice` });
        seen.add(key);
        space();
        if (text[i] !== ':') bad(`the : after ${key} is missing`);
        i++;
        space();
        value([...path, key], at);
      });
    } else if (text[i] === '[') each(']', (n) => value([...path, n]));
    else if (text[i] === '"') string();
    else {
      NUMBER_OR_WORD.lastIndex = i;
      if (!NUMBER_OR_WORD.test(text)) bad('a value is missing (a text goes in quotes; no comments, no , before a ] or })');
      i = NUMBER_OR_WORD.lastIndex;
    }
  };
  space();
  value([]);
  space();
  if (i < text.length) bad('something follows the end of the JSON');
  return {
    value: JSON.parse(text),
    twice,
    lineOf: (path) => { for (let n = path.length; n > 0; n--) { const line = lines.get(id(path.slice(0, n))); if (line) return line; } return lines.get(id([])) ?? 1; },
  };
}

/** What a schema says of a value; Zod's `safeParse` fits. */
interface Checks<T> {
  safeParse(v: unknown): { success: true; data: T; error?: undefined }
    | { success: false; error: { issues: Array<{ path: Array<string | number>; message: string } & ({ code: 'unrecognized_keys'; keys: string[] } | { code: string; keys?: undefined })> } };
}

/** A file's text as `schema` takes it, or every problem found in it, the first line first (a syntax error hides the rest). */
export function readChecked<T>(raw: string, schema: Checks<T>): { value: NonNullable<T> } | { problems: Problem[] } {
  const text = raw.replace(/^\uFEFF/, '');
  const garbled = text.indexOf('\uFFFD');
  if (garbled >= 0) return { problems: [{ line: text.slice(0, garbled).split('\n').length, what: 'this is not UTF-8 text: save the file as UTF-8' }] };
  let json: ReadJson;
  try { json = readJson(text); } catch (e) {
    if (e instanceof NotJson) return { problems: [{ line: e.line, what: e.message }] };
    throw e;
  }
  const read = schema.safeParse(json.value);
  const problems = [...json.twice];
  for (const issue of read.error?.issues ?? []) {
    // An unknown key is an issue of the object around it: the line to name is the key's own.
    if (issue.keys) for (const key of issue.keys) problems.push({ line: json.lineOf([...issue.path, key]), what: `${place([...issue.path, key])}: Fleet knows no such key here` });
    else problems.push({ line: json.lineOf(issue.path), what: `${issue.path.length ? `${place(issue.path)}: ` : ''}${issue.message}` });
  }
  return problems.length || !read.success ? { problems: problems.sort((a, b) => a.line - b.line) } : { value: read.data! };
}

/** `domains[1].folders[0].path`. */
const place = (path: ReadonlyArray<string | number>) => path.map((p, i) => (typeof p === 'number' ? `[${p}]` : i ? `.${p}` : p)).join('');
