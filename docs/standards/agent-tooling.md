# Agent tooling: where instructions live, settings, hooks, skills, agents

How Claude Code (and any agent) is set up in this repository. Decided by the owner on
2026-12-11 (ADR-004, whose text moved here; its last version is `git show b0e037b2:docs/decisions/ADR-004-agent-tooling-instruction-budget-and-auto-skills.md`); checked by `G-AGENT-TOOLING`.

## 1. Where an instruction lives (the instruction budget)
`CLAUDE.md` loads on every turn of every session, so each rule has **one home** and the others link to it:

| Home | Loads | Holds |
|---|---|---|
| `CLAUDE.md` | every turn | the north star, its one number (the owner's screen time) and its tests (the pitch itself is [`docs/vision.md`](../vision.md)), the ⛔ list and how a grant works, the scope rules P-1…P-5, the Laws in a line or two each, writing to a human, the repository map, the commands. **At most 120 lines** |
| `.claude/rules/<area>.md` | when a file under its `paths:` is read or edited | the short checklist for those paths, linking to its standard |
| `.claude/skills/auto-<name>/SKILL.md` | when its description matches the task, or on `/auto-<name>` | a procedure (ship, release, verify, review, build a roadmap task, add a component, close a session) |
| `docs/standards/<topic>.md` | from a link | the why and the full detail |
| `.claude/agents/<name>.md` | when the main session consults the agent | who the agent is and its lane; it links to the rules, never restates them |
| a hook (§3) | on its event, run by the harness | what must happen every time and a script can check |

**The tests a line passes to stay** (Claude Code's own guidance, read 2026-12-18:
[memory](https://code.claude.com/docs/en/memory.md), [best practices](https://code.claude.com/docs/en/best-practices.md)):
- «Only write down what Claude can't find by reading the repo»: could it find this by reading the code, and would it
  go and look? If both are yes, the line goes. So `CLAUDE.md` holds no package table and no file layout: it points at
  [`architecture.md`](architecture.md) and the READMEs.
- Shorter is followed better: the guidance is under 200 lines per file, because longer files «consume more context
  and reduce adherence». Fleet holds 120, checked by `G-AGENT-TOOLING`.
- Concrete enough to verify, grouped under headers and bullets. Emphasis is rare: piling it on «mostly makes Claude
  over-apply the rule», and a line that keeps needing it belongs in a hook.
- A skill's body and a path-scoped rule load only when used; an `@import` loads with `CLAUDE.md` every time, so
  Fleet links instead of importing.
- The guidance says nothing on where a project's purpose goes. Putting the north star first is Fleet's own choice.

Before adding a line to `CLAUDE.md`, ask whether it must hold on every turn of every session. If it applies to some
paths, it goes in their rule file; a procedure goes in a skill; the why in a standard. Moving a rule never deletes it:
every situation it governed must still load it.

## 2. Settings: deny, never ask
[`.claude/settings.json`](../../.claude/settings.json) has no `ask` list: the grant for a ⛔ act is the owner's words in
their turn (CLAUDE.md), asked for before acting. Its `deny` list refuses, without a prompt:
- reading `.env` files, Fleet's secrets (`~/.fleet/**/secrets.json`) and Claude Code's credentials (P-3 holds for
  agents too);
- `pkill` and `killall`: the owner's live Fleet may run on this machine, so test processes are ended only by exact pid
  (`kill <pid>`) or by their own marker, never by a pattern.

## 3. Hooks
A hook here is deterministic, never prompts, never performs or gates a ⛔ act, and writes only under `tmp/.cache/`.
- **SessionStart** → `node tools/hooks/session-start.mjs`: at most six lines: the branch and how far it is from
  `origin/main` (local refs, no network), uncommitted paths, local CI's verdict for `HEAD`'s tree, a warning when the
  owner's live Fleet runs here (the pid in `node.lock` of `FLEET_NODE_DATA` or `~/.fleet/node` still runs a
  fleet-node: the one read of the owner's data agents are allowed), where the roadmap is and the next free ADR
  number, and whether the git hooks are on. Always exits 0.
- **Stop** → `node tools/hooks/stop-gates.mjs`: only when the tree differs from `HEAD` or `HEAD` is ahead of
  `origin/main`, and only for a tree with no green verdict yet, it runs every gate (about 2 s). Green: the stop goes
  on. Red: exit 2 with the failures, so the agent fixes the cause (Law 1). Loop guard: when the agent is already
  continuing because of this hook and the failure is the same, or after three sends in a row, the stop goes through
  with a note for the owner (a `systemMessage`, which Claude Code shows them). A run without a verdict (time-out) is said once, never a red.
- **Tests:** `npm run test:tools` (`tools/hooks/hooks.test.mjs`, in throwaway git repositories).
- **Hooks run the checkout's own scripts:** a branch that edits `tools/hooks/` runs its own hook code. Fleet has one
  owner and no forks to fear, and the autonomous lane refuses any change to `tools/`.
- **Turning them off** for one checkout: `"disableAllHooks": true` in `.claude/settings.local.json` (never committed).
- **The git pre-push hook** is a different thing (`sh tools/hooks/install.sh`): it runs the gates before every push
  and refuses a push to `main` whose tree local CI has not passed ([`local-ci.md`](local-ci.md)).

## 4. Skills and agents
- **Skills** ([`.claude/skills/`](../../.claude/skills/)), each with its trigger in its description:
  `/auto-ship` (the autonomous lane, [`autonomous-lane.md`](autonomous-lane.md)), `/auto-release` (is this ready for
  main? measured, then the ask), `/auto-verify` (after a push: did it hold?), `/auto-review` (an independent
  adversarial review by a fresh subagent), `/auto-roadmap` (take a `roadmap` issue and build it end to end),
  `/auto-fca` (add or change a component the FCA way), `/auto-boundary` (the five questions before crossing a
  boundary), `/auto-brief` (where are we, in 15 seconds), `/auto-close` (end a session, leave nothing behind),
  `/auto-triage` (prune the backlog).
- **Agents** ([`.claude/agents/`](../../.claude/agents/README.md)): `fca-architect`, `reviewer`, `tui-fidelity`,
  `docs-governance`. None can invoke another agent: orchestration stays in the main session.

**Wrong if:** `CLAUDE.md` passes 120 lines or no longer opens with the north star, a rule is stated in two homes that disagree, a hook prompts, blocks or
performs a ⛔ act, or a skill is named other than `auto-*`.
