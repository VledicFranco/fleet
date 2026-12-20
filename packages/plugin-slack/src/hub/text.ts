// Slack's own way of writing a message (mrkdwn) as plain words, and whether one names the owner. Pure. What a person
// types as < or & reaches us escaped, so a mention or a link in angle brackets is always one Slack made: the brackets
// are read first and the escapes undone last, or a message could write a mention that is none.

/** What the ids in a message are called; undefined where it is not known. */
export interface Names {
  me: string;
  person(id: string): string | undefined;
  channel(id: string): string | undefined;
  group(id: string): string | undefined;
}

/** More than any card shows. */
const LONGEST = 4000;
const EVERYONE = new Set(['!here', '!channel', '!everyone']);

function tag(inner: string, names: Names): string {
  const bar = inner.indexOf('|');
  const what = bar < 0 ? inner : inner.slice(0, bar);
  const label = bar < 0 ? '' : inner.slice(bar + 1).trim();
  if (/^@[UW]/.test(what)) { const id = what.slice(1); return id === names.me ? '@you' : `@${names.person(id) || label || 'someone'}`; }
  if (what.startsWith('#')) return `#${label || names.channel(what.slice(1)) || 'a channel'}`;
  if (what.startsWith('!subteam^')) return `@${label.replace(/^@/, '') || names.group(what.slice(9)) || 'a group'}`;
  if (EVERYONE.has(what)) return `@${what.slice(1)}`;
  // A date and whatever comes next: each carries the words to show.
  return what.startsWith('!') ? label : label || what.replace(/^(mailto|tel):/, '');
}

const AROUND = String.raw`\s()\[\]{}"'«»“”.,;:!?…—–-`;
/**
 * *bold*, _italic_ and ~struck~, where Slack itself would read them so: 2*3*4 and a_file_name stay. Each looks no further
 * than the next mark of its kind, so a text made of nothing but marks costs no more than another.
 */
const MARKS = ['*', '_', '~'].map((m) => new RegExp(String.raw`(^|[*_~${AROUND}])[${m}](?=\S)([^\n${m}]*[^\s${m}])[${m}](?=$|[*_~${AROUND}])`, 'gm'));
const CODE = /(```[\s\S]*?```|`[^`\n]+`)/;

const unmarked = (s: string): string => MARKS.reduce((out, mark) => out.replace(mark, '$1$2'), s);

export function wordsOf(raw: string, names: Names): string {
  return raw.slice(0, LONGEST).split(CODE)
    .map((part, i) => (i % 2 ? part.replace(/^`+|`+$/g, '') : unmarked(part)))
    .join('')
    .replace(/<([^<>]*)>/g, (_, inner: string) => tag(inner, names))
    .replace(/<[^<>]*$/, '')
    .replace(/&(lt|gt|amp);/g, (_, e: string) => ({ lt: '<', gt: '>', amp: '&' })[e]!);
}

/** The people a message names, for their names to be looked up. */
export const peopleIn = (raw: string): string[] => [...raw.slice(0, LONGEST).matchAll(/<@([UW][A-Z0-9]{1,39})[|>]/g)].map((m) => m[1]);

/** It names the owner, or a group they are in. Calling everybody (@here, @channel) names nobody. */
export function namesOwner(raw: string, me: string, groups: ReadonlySet<string>): boolean {
  if (raw.includes(`<@${me}>`) || raw.includes(`<@${me}|`)) return true;
  for (const m of raw.matchAll(/<!subteam\^([A-Z0-9]{1,40})/g)) if (groups.has(m[1])) return true;
  return false;
}
