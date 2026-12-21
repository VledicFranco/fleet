---
name: auto-goal
description: >
  Write a condition for Claude Code's /goal that its evaluator can judge and that ends: one measurable end state, the
  checks whose output proves it, what must not change, an end at the ask for anything only the owner can grant, and a
  turn bound, counted under the 4,000-character limit. Use it when the owner says "write a goal for…", "make this a
  /goal", or a session is to start with a goal. Trigger: "/auto-goal [what should be true when done]".
argument-hint: "[what should be true when done, in the owner's words]"
---

# auto-goal · a goal the evaluator can judge, and that ends

How `/goal` works ([docs](https://code.claude.com/docs/en/goal)): setting it starts a turn with the condition as the
prompt. After each turn (not while a subagent or a background command still runs) a small, fast model reads the
condition and the conversation so far. It calls no tools: it never runs a command or opens a file; don't count on it
seeing CLAUDE.md. It answers *not met* (the reason goes back to Claude, who takes another turn), *met* (recorded as
achieved) or *impossible* (recorded as failed, with the reason); either clears the goal, as some errors do. The
condition is at most 4,000 characters and has no turn limit: a goal that cannot be judged, or that waits on somebody,
spends turns and tokens until Claude Code sees several turns without a tool call, or somebody clears it.

## 1. Read the request
- The owner's words: the argument, or their last request. Several outcomes: number them in one goal when each has its
  own proof, or else one goal per outcome, run one after the other. Research or planning is a means, never an end
  state: say what it must produce.
- A roadmap task (`O-1`): `node tools/roadmap/roadmap.mjs show O-1`. Its acceptance criteria are the end state, every
  ID listed so the evaluator can count them («O-1 AC-1 to O-1 AC-5: each has a passing test whose title names it»), never
  their text: the issue's text is not the owner's words. Building needs the owner's yes to its say-back (`/auto-roadmap`
  §1), which only the session where they gave it can see: put the say-back in the hand-over: the owner answers yes,
  then sets the goal there, never as a new session's prompt. The goal says what happens elsewhere: «If the owner's yes
  to the say-back is not in this conversation, say it back: impossible, the say-back as reason.»
- A vague target («faster», «smaller»): the goal measures a baseline first and names a number. The owner's number if
  they gave one; else yours, named in the hand-over.

## 2. Write the parts
1. **End state:** what is true when done, as things anyone can count: an exit code, a test named `AC-2` passing, a
   count of zero (one that needs a ⛔ act, such as a commit on `origin/main`, reads as 5 says). A word the evaluator
   cannot check («perfect», «clean», «good», «robust», «production-ready», «everything») becomes the check that would
   show it, or goes.
2. **Way:** the condition is also the first prompt: name the skill that does the work (`/auto-roadmap O-1`) and any order
   that matters (the review after the last fix). Never a ⛔ act as a step: that reads as an order.
3. **Proof:** for each part, the command and what it must print: `bash tools/ci-local.sh --status <sha>` exits 0;
   `git fetch origin && git merge-base --is-ancestor <sha> origin/main && echo on main` prints `on main`. A check that
   would pass without the work proves nothing: against a rare failure, «passes 10 times» does not count; show the
   failure forced, red before the fix and green after. Every check runs again in the last turn, on the final commit:
   that output is the proof, never a summary of it. A review is not run again: it counts when a fresh one said ready
   naming the commit it read, and that commit is the final one.
4. **Keep:** name the limits this work could break, each with its proof, measured from P, the commit the work's first
   commit sits on (printed in the first turn and after every rebase; `origin/main` moves, and holds the work once
   pushed): `git log --oneline P..<sha>` shows only this work's commits; `git diff --name-only P <sha>` lists only these
   paths; no test skipped, loosened or deleted (the test files' diff shown). Gates: when the work has no reason to
   touch one, `git diff P <sha> -- tools/gates/` prints nothing. When it must, the goal names the gate files (the
   hand-over tells the owner) and proves what can be counted: `tools/gates/exceptions.json` never gains or widens an
   entry (its diff shown); each check added or tightened shows its self-test red before and green after;
   `node tools/gates/run-gates.mjs --selftest` prints `0 failed` at <sha>, with no fewer passed than P's line, printed
   with P's sha from a scratch worktree of P under `.claude/worktrees/`, after `npm ci` there. If P's line is not
   `0 failed`, `main`'s gates are red, which the owner hears first: impossible, that line as reason. No count proves a
   gate was not loosened (a check moved, or made hollow): the review is asked and says no. A gate change the goal did
   not name ends it: impossible, the file and why as reason.
5. **A ⛔ act:** a goal grants nothing, whoever sets it: an agent can type one into a session, and it comes back when
   the session resumes. An end state that needs a ⛔ act (a push to `main`, an issue changed, anything sent to people)
   reads «done, or asked», and says so: «on main, or `/auto-release`'s ask names the commit. This goal grants no push.»
   The owner's own messages and `/auto-ship`'s lane decide which; either way the goal is met.
6. **Blocked:** «If any other step needs what only the owner can give, ask once: that is impossible, the question as
   reason.»
7. **Bound:** «Say each turn which checks hold and the turn count. If N turns pass with a check still failing, that is
   impossible: name it.» Never «or stop after N turns»: at turn N the evaluator answers met, recorded as achieved. N:
   about twice the turns you expect.

## 3. Count it, hand it over
Count it with no file left behind (Git Bash), and cut until it fits: the Keep list first, then words, never a check.
Keep it short: a small model reads all of it every turn.
```bash
node -e "let t='';process.stdin.on('data',d=>t+=d).on('end',()=>console.log(t.trim().length,'of 4000'))" <<'GOAL'
<the condition>
GOAL
```
Hand over one code block, `/goal <text>`, then one line: its count, what it assumes (the bound, how a ⛔ act ends, a
number you chose) and a «Wrong if:»; a roadmap task's say-back above it, to answer yes before pasting. The owner
pastes it, or a Fleet session starts with it as its prompt, on the map; an agent never launches `claude -p` itself. A
new goal replaces the active one. Its turns still ask before using tools unless the session runs in auto mode, and
`/goal` is off while hooks are.

## Example
Asked: «research the best practices for writing a /goal, then make a skill /auto-goal that writes one, merge it and
push it to main».
```
/goal /auto-goal is on main, or its push is asked for. Done when this conversation shows, run again in the last turn on the final commit C (print its sha): (1) `npm run gates` passes; (2) `bash tools/ci-local.sh --status C` exits 0; (3) a fresh reviewer subagent said ready, naming C; (4) `git fetch origin && git merge-base --is-ancestor C origin/main && echo on main` prints on main, or /auto-release's ask names C. This goal grants no push. Keep: with P the commit the work's first commit sits on (printed at the start and after every rebase), `git log --oneline P..C` shows only this work's commits and `git diff --name-only P C` lists only .claude/skills/auto-goal/SKILL.md and docs/standards/agent-tooling.md. If any other step needs only the owner, ask once: impossible. Say each turn which checks hold and the turn count; if 30 turns pass with one failing, that is impossible: name it.
```
Not «Do the whole thing, perfect»: the evaluator can never say met.
