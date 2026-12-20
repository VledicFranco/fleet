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

/** A dialog for a command, 80 columns wide. Not recorded, and its title is not in the program's strings as a whole: the real one may be drawn another way. */
export const RUN = (command: string, description = 'Runs it', title = 'Bash command') => `${'─'.repeat(80)}\n ${title}\n\n   ${command.replaceAll('\n', '\n   ')}\n   ${description}\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No`;
