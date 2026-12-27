// Dialogs of Claude Code as they were drawn, for the tests of the classifier.
export const PERMISSION = `⏺ Write(perm-test.txt)
────────────────────────────────────────────────────────────────────────────────
 Create file
 perm-test.txt
 Do you want to create perm-test.txt?
 ❯ 1. Yes
   2. Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session (shift+tab)
   3. No
 tab to amend · ctrl+x r to report unwanted prompt · esc to cancel`;

// Not recorded: the words of these three are the program's own strings (read out of 2.1.353), how they are set is taken from the dialog
// above. Each also as a phone shows it, 45 columns wide.
export const PLAN = `${'─'.repeat(80)}
 Ready to code?

 Here is Claude's plan:
${'╌'.repeat(80)}
 1. Ask: Do you want to create the table?
 2. Fill it
${'╌'.repeat(80)}

 Would you like to proceed?

 ❯ 1. Yes, and use auto mode
   2. Yes, manually approve edits
   3. No, keep planning`;
export const PLAN_45 = PLAN.replace(/([─╌])\1+/g, (r) => r[0].repeat(45)).replace('like to proceed', 'like\n to proceed').replace('manually approve edits', 'manually approve\n   edits');

export const FETCH = `${'─'.repeat(80)}
 Fetch

   https://example.com/prices
   Claude wants to fetch content from example.com

 Do you want to allow Claude to fetch this content?
 ❯ 1. Yes
   2. Yes, and don't ask again for example.com
   3. No, and tell Claude what to do differently (esc)`;
export const FETCH_45 = FETCH.replace('─'.repeat(80), '─'.repeat(45)).replace('fetch this content', 'fetch this\n content').replace('what to do', 'what\n   to do');

/** Claude's own question: its words are the call's, but for «Type something else». That a rule sets a last option apart is remembered, not read. */
export const QUESTION = `${'─'.repeat(80)}
 ☐ Login

Which way should people log in to the new page?

❯ 1. A password
     Kept by us
  2. A link by mail
  3. Type something else
${'─'.repeat(80)}
  4. Chat about this`;
export const QUESTION_45 = QUESTION.replaceAll('─'.repeat(80), '─'.repeat(45)).replace('log in to', 'log in\nto');
export const MENUS = { PERMISSION, PLAN, PLAN_45, FETCH, FETCH_45, QUESTION, QUESTION_45 };

/** A dialog for a command, 80 columns wide, set as `TIP` below was recorded, without its tip and with fewer options. */
export const RUN = (command: string, description = 'Runs it', title = 'Bash command') => `${'─'.repeat(80)}\n ${title}\n\n   ${command.replaceAll('\n', '\n   ')}\n   ${description}\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No`;

/** As 2.1.271 drew it on macOS, 120 and 45 columns wide: right under the title a tip of Claude Code's own, and the option that the tip is about. */
export const TIP = `${'─'.repeat(120)}
 Bash command
 Tip: auto mode handles these prompts for you — choose "switch to auto mode" below

   touch /tmp/work/out/a.txt
   Create a file

 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and always allow access to /tmp/work/out from this project
   3. Yes, and switch to auto mode · auto mode handles these prompts for you
   4. No

 Esc to cancel · Tab to amend`;
export const TIP_45 = `${'─'.repeat(45)}
 Bash command
 Tip: auto mode handles these prompts for${' '}
 you — choose "switch to auto mode" below

   touch
   /tmp/work/out/a.txt
   Create a file

 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and always allow access to
      /tmp/work/out from this
      project
   3. Yes, and switch to auto mode · auto${' '}
      mode handles these prompts for you
   4. No

 Esc to cancel · Tab to amend`;

/** `text`, its lines broken as Claude Code does on a terminal `wide`, each set in `indent`. */
const wrapped = (text: string, indent: number, wide: number): string => text.split('\n').flatMap((part) => broken(part, wide - indent - 1)).join(`\n${' '.repeat(indent)}`);
/** The dialogs in which the name of a folder or a file stands, or a question of Claude's own that it put `name` in, each on a terminal `wide`, the mark on option `mark`: options as in TIP_45, a file's frame as Claude Code sets it. */
export const NAMED: Record<'command' | 'tip' | 'file' | 'question' | 'choice', (name: string, wide: number, mark?: number) => string> = {
  command: (name, wide, mark) => asking(wide, mark, ' Bash command\n\n   ls\n   Lists it\n', 'Do you want to proceed?', ['Yes', `Yes, and always allow access to ${name} from this project`, 'No']),
  tip: (name, wide, mark) => asking(wide, mark, ` Bash command\n ${wrapped('Tip: auto mode handles these prompts for you — choose "switch to auto mode" below', 1, wide)}\n\n   ls\n   Lists it\n`, 'Do you want to proceed?',
    ['Yes', `Yes, and always allow access to ${name} from this project`, 'Yes, and switch to auto mode · auto mode handles these prompts for you', 'No']),
  file: (name, wide, mark) => asking(wide, mark, ` Create file\n ${wrapped(name, 1, wide)}\n${'╌'.repeat(wide)}\n  1 hello\n${'╌'.repeat(wide)}`, `Do you want to create ${name}?`, ['Yes', 'Yes, and switch to accept edits (auto-approve file edits) for this session (shift+tab)', 'No']),
  question: (name, wide, mark) => asking(wide, mark, ' ☐ Delete\n', `Shall I delete it? ${name}`, ['Keep', 'Delete everything', 'Type something else']),
  choice: (name, wide, mark) => asking(wide, mark, ' ☐ Delete\n', 'Shall I delete it?', [`Keep ${name}`, 'Delete everything', 'Type something else']),
};
function asking(wide: number, mark = 1, above: string, question: string, options: string[]): string {
  return `${'─'.repeat(wide)}\n${above}\n ${wrapped(question, 1, wide)}\n${options.map((o, i) => ` ${i + 1 === mark ? '❯' : ' '} ${i + 1}. ${wrapped(o, 6, wide)}`).join('\n')}\n\n Esc to cancel · Tab to amend`;
}

/** A plan as it was drawn (2.1.341 on Linux, 120 columns, 40 lines; the same trial as below): no rule of the dialogs above it, its last option another one. */
export const PLAN_DRAWN = `${'▔'.repeat(120)}
   Ready to code?
   Here is Claude's plan:

  ${'╌'.repeat(116)}
   The plan

   Write one file.
  ${'╌'.repeat(116)}
${'\n'.repeat(30)}  ${'─'.repeat(116)}
   Would you like to proceed?

   ❯ 1. Yes, and use auto mode
     2. Yes, manually approve edits
     3. Tell Claude what to change
        shift+tab to approve with this feedback

   esc to cancel`;

/** What the sandbox asks by itself, no call's (2.1.341 on Linux, 120 columns, its sandbox on; the trial of 2026-12-23): alone, and while another call waited behind it, which it counts beside its title. */
export const CONNECTS = `${'─'.repeat(120)}
 Network request outside of sandbox

${'╌'.repeat(120)}
 Host: beside.invalid
${'╌'.repeat(120)}

 Do you want to allow this connection?
 ❯ 1. Yes
   2. Yes, and don't ask again for beside.invalid
   3. No, and tell Claude what to do differently

 enter to confirm · esc to cancel`;
/** What the program's strings have right behind that dialog's own (2.1.341, 2.1.355 to 2.1.357): behind the name, where that yes is for every project. Never seen drawn. */
export const EVERYWHERE = ' in any project (user settings)';
export const CONNECTS_2_OF_2 = CONNECTS.replace('sandbox\n', `sandbox${' '.repeat(78)}2 of 2\n`);
/** The same for another host, on a terminal of `cols` columns: a word that is longer than a line goes on in the next one, set in as its own line is. How 2.1.341 breaks it was not seen. `behind`: what stands behind the name in the option that stops the asking. */
export const connects = (host: string, cols = 120, behind = '') => CONNECTS.replace(/(?<=again for )beside\.invalid/, () => host + behind).replace('beside.invalid', () => host).split('\n').flatMap((l) => {
  if (/^[─╌]/.test(l)) return [l.slice(0, cols)];
  const edge = /^[\s❯]*(?:\d\. )?/.exec(l)![0].length, out = [''];
  for (const word of l.slice(edge).split(' ')) {
    const last = out.at(-1)!, room = cols - edge;
    if (last && last.length + 1 + word.length <= room) { out[out.length - 1] = `${last} ${word}`; continue; }
    if (last) out.push('');
    for (let rest = word; ; rest = rest.slice(room)) { out[out.length - 1] = rest.slice(0, room); if (rest.length <= room) break; out.push(''); }
  }
  return out.map((x, i) => (i ? ' '.repeat(edge) : l.slice(0, edge)) + x);
}).join('\n');

/**
 * What a session that was started under another login than its account's asks before it goes on, as an owner's computer showed it on 2026-12-24, read off the screen and with invented
 * addresses; its rule ran over the whole width. The options have no numbers, and the one that is marked ends the session.
 */
export const ANOTHERS = `${'▔'.repeat(120)}
  This session belongs to another account

  Started as    first@example.com
  Logged in as  second@example.com

  ❯ Exit Claude Code
    Change login
    Copy to second@example.com and continue
    Continue, and don't ask again for first@example.com → second@example.com

  enter to confirm · esc to exit`;
/** The same on a phone, 45 columns wide. Not seen: only its last option is too long, and it goes on under its first word as other dialogs' do. */
export const ANOTHERS_45 = ANOTHERS.replace(/▔+/, '▔'.repeat(45)).replace('again for first@', 'again for\n    first@').replace(' → second', ' →\n    second');

/** `text` as Claude Code breaks it in a room of so many columns: at its words, the blank between two left at a line's end or, where that is full, at the next one's start; a word that is longer than the room goes on in the next line (wrap-ansi with `hard` and without `trim`, as in 2.1.112's published source). */
function broken(text: string, room: number): string[] {
  const rows = [''], put = (s: string) => { rows[rows.length - 1] += s; }, left = () => room - rows.at(-1)!.length;
  text.split(' ').forEach((word, i) => {
    if (i) { if (left() <= 0) rows.push(''); put(' '); }
    if (word.length > room) {
      if (Math.floor((word.length - 1) / room) < 1 + Math.floor((word.length - left() - 1) / room)) rows.push('');
      for (const ch of word) { if (left() <= 0) rows.push(''); put(ch); }
    } else { if (word.length > left() && rows.at(-1)) rows.push(''); put(word); }
  });
  return rows;
}
/**
 * The limit notice at the foot of a conversation, on a terminal of `cols` columns: behind «⎿», each line it is broken into set in under its first, and under it, in the same place, what Claude Code
 * offers there (`under`: it comes and goes). Not recorded: the notice's words and the set of both are 2.1.112's published source; how a text of Claude Code's own breaks was recorded at 60 and 30 columns
 * (docs/spikes/tui-web/results/2026-12-20-box-windows).
 */
export const limited = (said: string, cols = 120, under = '/upgrade to increase your usage limit.') => [
  '❯ do some work', ...[said, under].filter(Boolean).flatMap((text) => broken(text, cols - 5)).map((l, i) => `${i ? '     ' : '  ⎿ \u00a0'}${l}`),
].join('\n');

/**
 * A question of Claude Code's own over the prompt box, laid out as 2.1.358 drew one once a turn had ended, at 120 columns: its words and the session's name are made up.
 * `wide`: broken into lines as a narrower terminal breaks them. `over`: what stands above its rule; `typed`: what its box holds.
 */
export function offered({ title = 'Shorter answers on a small screen?', says = 'Claude can keep what it says short there. Takes about a minute.', options = ['Yes', 'Not now', "Don't show again"], mark = 0, wide = 120, typed = '',
  over = '❯ Read the first line of README.md\n\n⏺ It is the name of the project.\n\n✻ Sautéed for 3s · done 5:26 PM\n\n' } = {}): string {
  const broken = (l: string, edge: string) => { const out = ['']; for (const word of l.split(' ')) if (`${out.at(-1)} ${word}`.length < wide - edge.length) out.push(`${out.pop()} ${word}`.trim()); else out.push(word); return out.map((x) => edge + x); };
  const list = options.flatMap((o, i) => broken(`${i + 1}. ${o}`, '     ').map((l, n) => (n ? `  ${l}` : `  ${i === mark ? '❯' : ' '} ${l.trim()}`)));
  return [over + '─'.repeat(wide), ...broken(title, '  '), '', ...broken(says, '  '), '', ...list, '', ...broken('enter to confirm · esc to cancel', '  '),
    `${'─'.repeat(wide - 12)} shop-hours ─`, `❯ ${typed}`, '─'.repeat(wide), '  ⏵⏵ auto mode on (shift+tab to cycle)'].join('\n');
}
