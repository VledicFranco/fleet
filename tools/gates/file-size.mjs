// G-FILE-SIZE: no hand-written source file grows past 500 lines. A file that size holds several things that change
// for different reasons, and every reader pays for all of them (FCA: the inside of a component is small parts).
// Counted: tracked .ts, .tsx, .mts, .mjs, .js and .css files, tests included. A line longer than LINE_WIDTH counts once
// per LINE_WIDTH characters, so joining lines does not hide size. Recorded debt: a file listed under G-FILE-SIZE in
// exceptions.json (with its reason) may stay over the limit but never grow past its ceiling in G-FILE-SIZE-MAX; a
// ceiling is lowered freely, never raised, and an entry whose file is back under the limit fails until deleted.
import { EXC, read, staleException, unreasonedExceptions } from './checkout.mjs';

export const FILE_SIZE_LIMIT = 500;
export const LINE_WIDTH = 160;
const COUNTED = /\.(ts|tsx|mts|cts|mjs|cjs|js|css)$/;
const NOT_HAND_WRITTEN = /(^|\/)(node_modules|dist|vendor)\/|\.d\.ts$|^docs\/spikes\//;

export const isCounted = (rel) => COUNTED.test(rel) && !NOT_HAND_WRITTEN.test(rel);

/** Lines as an editor numbers them, a line past LINE_WIDTH once per LINE_WIDTH characters or part. */
export function sizeLines(text) {
  if (text === '') return 0;
  const lines = text.split('\n');
  if (text.endsWith('\n')) lines.pop();
  return lines.reduce((n, line) => n + Math.max(1, Math.ceil(line.length / LINE_WIDTH)), 0);
}

/** Pure: errors for one file given its size and its recorded exception and ceiling. */
export function fileSizeErrors(rel, lines, excused, ceiling) {
  if (lines <= FILE_SIZE_LIMIT) return excused ? [`${rel}: ${lines} lines, now under ${FILE_SIZE_LIMIT}; delete its G-FILE-SIZE and G-FILE-SIZE-MAX entries`] : [];
  if (!excused) return [`${rel}: ${lines} lines (limit ${FILE_SIZE_LIMIT}): split it into parts that change for one reason each (a folder behind an index.ts)`];
  if (typeof ceiling !== 'number') return [`${rel}: listed in G-FILE-SIZE without a ceiling in G-FILE-SIZE-MAX`];
  if (lines > ceiling) return [`${rel}: ${lines} lines, past its recorded ceiling of ${ceiling}: put what this change adds in a file of its own`];
  return [];
}

export function gFileSize(files) {
  const errors = [...unreasonedExceptions('G-FILE-SIZE')];
  const seen = new Set();
  for (const rel of files.filter(isCounted)) {
    seen.add(rel);
    errors.push(...fileSizeErrors(rel, sizeLines(read(rel)), EXC['G-FILE-SIZE']?.[rel], EXC['G-FILE-SIZE-MAX']?.[rel]));
  }
  for (const rel of Object.keys(EXC['G-FILE-SIZE'] ?? {})) if (!seen.has(rel)) errors.push(...staleException('G-FILE-SIZE', rel, false).map((e) => e.replace('now passes', 'is gone')));
  return errors;
}

export function fileSizeSelftest(t) {
  t(sizeLines('a\nb\n') === 2 && sizeLines('a\nb') === 2 && sizeLines('') === 0, 'G-FILE-SIZE counts lines as an editor numbers them');
  t(sizeLines('x'.repeat(LINE_WIDTH * 2 + 1)) === 3, 'G-FILE-SIZE counts a long line as the lines it would take');
  t(fileSizeErrors('a.ts', FILE_SIZE_LIMIT, undefined, undefined).length === 0, 'G-FILE-SIZE accepts a file at the limit');
  t(fileSizeErrors('a.ts', FILE_SIZE_LIMIT + 1, undefined, undefined).length === 1, 'G-FILE-SIZE refuses a file past the limit');
  t(fileSizeErrors('a.ts', 600, 'old debt, split in O-9', 620).length === 0, 'G-FILE-SIZE lets a listed file stay under its ceiling');
  t(fileSizeErrors('a.ts', 621, 'old debt, split in O-9', 620).length === 1, 'G-FILE-SIZE refuses a listed file that grows past its ceiling');
  t(fileSizeErrors('a.ts', 100, 'old debt, split in O-9', 620).length === 1, 'G-FILE-SIZE fails a stale entry');
  t(isCounted('packages/x/src/a.tsx') && isCounted('packages/web/src/app.css') && !isCounted('packages/x/dist/a.js') && !isCounted('README.md'), 'G-FILE-SIZE counts sources and stylesheets, not build output or docs');
}
