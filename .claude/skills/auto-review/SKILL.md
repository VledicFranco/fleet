---
name: auto-review
description: >
  An independent adversarial review of a Fleet change before it reaches main (Law 2): spawn a fresh subagent that did
  not write the change, give it the diff and the rules (not your conclusions), and get a verdict with every finding
  ranked. Use it before /auto-release or /auto-ship, and after each round of fixes. Trigger: "/auto-review [range]".
argument-hint: "[git range, default origin/main..HEAD]"
---

# auto-review · a reviewer who did not write it

A review by the author confirms the author's assumptions. The reviewer is a **fresh subagent** (the `reviewer` agent,
`.claude/agents/reviewer.md`, or general-purpose with its brief), given the change, never your summary of it.

## The brief (paste it, filled in)
> Review the change `git diff <range>` in this repository adversarially. Read `CLAUDE.md`, `docs/standards/architecture.md`
> and the `.claude/rules/` files for the paths it touches. Run `/code-review` at high effort on it`<, and /security-review
> because it touches auth, arbitration, credentials or process handling>`. Look hardest for: broken scope rules P-1…P-5,
> an actor decided by request data, a process left running or killed by pattern, a test weakened instead of the code
> fixed, a gate relaxed, an import that only works by reaching past a door, behaviour changed without a test, docs out
> of step. You may run `npm run verify` and single e2e files (`cd packages/e2e && npx playwright test tests/<f>`);
> never `npm run e2e:live`, never touch `~/.fleet` or `~/.claude`, never kill processes by pattern, never push or
> commit. Whatever you run, use at most `<n>` cores in all (`npm run verify` takes every core: below that run its parts,
> `npm run typecheck`, `npm test -- --test-concurrency=<n>`, `npm run test:tools -- --test-concurrency=<n>` and
> `npm run gates`), and start nothing heavy, those runs included, before `<a time in UTC, or: now>`. Work in
> `<worktree>`; your scratch folder is `<a new folder of its own>`: write nothing outside these two, and delete nothing
> outside the scratch folder. Never try a recipe that names production, not even
> against a stand-in: change the name in it first. Report each finding as: severity (critical/high/medium/low),
> `file:line`, what fails, the input that makes it fail, and the fix. End with a verdict: ready, or not ready and
> why.`< The classifier flagged for attention: <its attention lines>; check what the change does to each of those as a rule.>`

## After
- Fix every critical, high and medium finding; fix or drop each low one (say which). Never argue a finding away
  without evidence.
- A fix is a new commit: run the review again on the new range until nothing medium or worse is open.
- The verdict and what was fixed go in the commit body (`Review: …`).

```
Review: ready | not ready: <the open findings>
Findings: <n> (<critical/high/medium/low>), fixed: <…>, dropped: <low ones, with why>
Reviewer: fresh subagent, /code-review high<, /security-review>
```
