# Agent tooling: where instructions live, settings, hooks, skills, agents

How Claude Code (and any agent) is set up in this repository. Decided by the owner on
2026-12-11 (ADR-004, whose text moved here; its last version is `git show b0e037b2:docs/decisions/ADR-004-agent-tooling-instruction-budget-and-auto-skills.md`); checked by `G-AGENT-TOOLING`.

## 1. Where an instruction lives (the instruction budget)
`CLAUDE.md` loads on every turn of every session, so each rule has **one home** and the others link to it:

| Home | Loads | Holds |
|---|---|---|
| `CLAUDE.md` | every turn | the north star, its one number (the owner's screen time) and its tests (the pitch itself is [`docs/vision.md`](../vision.md)), the ⛔ list and how a grant works, the scope rules P-1…P-5, the Laws in a line or two each, writing to a human, where things are, the commands. **At most 125 lines** |
| `.claude/rules/<area>.md` | when a file under its `paths:` is read or edited | the short checklist for those paths, linking to its standard |
| `.claude/skills/auto-<name>/SKILL.md` | when its description matches the task, or on `/auto-<name>` | a procedure (ship, release, verify, review, build, read or change a roadmap task, add a component, close a session) |
| `docs/standards/<topic>.md` | from a link | the why and the full detail |
| [`building-fast.md`](building-fast.md) | before a large goal, from the README | how to order, split, check and land work fast with no loss of quality, the evidence for it, and the dated learnings each run adds to |
| `.claude/agents/<name>.md` | when the main session consults the agent | who the agent is and its lane; it links to the rules, never restates them |
| a hook (§3) | on its event, run by the harness | what must happen every time and a script can check |

**The tests a line passes to stay** (Claude Code's own guidance, read 2026-12-18:
[memory](https://code.claude.com/docs/en/memory.md), [best practices](https://code.claude.com/docs/en/best-practices.md)):
- «Only write down what Claude can't find by reading the repo»: could it find this by reading the code, and would it
  go and look? If both are yes, the line goes. So `CLAUDE.md` holds no package table and no file layout: it points at
  [`architecture.md`](architecture.md) and the READMEs.
- Shorter is followed better: the guidance is under 200 lines per file, because longer files «consume more context
  and reduce adherence». Fleet holds 125, checked by `G-AGENT-TOOLING`.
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
- `pkill` and `killall`: the owner's live Fleet may run on this machine, so test processes are ended only as CLAUDE.md
  ⛔ says (`kill <pid>`, and only your own run's).

What is committed is public, so `G-PRIVATE-DATA` refuses, in any file that is not binary, private keys, the tokens of
Anthropic, GitHub, Slack, Google, AWS and npm, the secret address of a calendar or a Slack channel, a linked WhatsApp
device's keys, email addresses, home folders and time zones that place somebody. A stand-in for one is too short to be
real (`xoxp-stand-in`), or the test puts it together while it runs.

## 3. Hooks
A hook here is deterministic, never prompts, never performs or gates a ⛔ act, and writes only under `tmp/.cache/`.
Every hook is in `.claude/settings.json` (no skill or agent declares hooks) and of type `command`, and its command is
exactly `[ -n "$CLAUDE_PROJECT_DIR" ] && cd "$CLAUDE_PROJECT_DIR" 2>/dev/null || exit 1;` then
`node "$CLAUDE_PROJECT_DIR/tools/hooks/<script>.mjs"` (`G-AGENT-TOOLING` checks both). A relative PATH entry such as `.`
then resolves in the launch folder, whose own files are the hooks that run, never in another agent's worktree or a
download the session reads, which may hold a planted `node`; and a launch folder unset or gone exits 1, which never
blocks a stop, where dash's failed `cd` exits 2, which blocks every stop.
- **SessionStart** → `node tools/hooks/session-start.mjs`, about the checkout the session works in (as the Stop hook
  chooses it, §5): at most seven lines: the branch and how far it is from `origin/main` (local refs, no network),
  uncommitted paths, a warning when `origin/main` changed `CLAUDE.md`, `.claude/` or `tools/hooks/` since the base of
  the folder the session was launched in (read them from `origin/main`, §5), local CI's verdict for
  `HEAD`'s tree, a warning when the
  owner's live Fleet runs here (the pid in `node.lock` of `FLEET_NODE_DATA` or `~/.fleet/node` still runs a
  fleet-node: the one read of the owner's data agents are allowed), where the roadmap is and the next free ADR
  number (counting `origin/main`'s), and whether the git hooks are on. Always exits 0.
- **Stop** → `node tools/hooks/stop-gates.mjs`, in the session's own worktree (chosen as §5 says): only when the
  tree differs from `HEAD` or `HEAD` is ahead of `origin/main`, and only for a tree with no green verdict yet, it runs
  every gate (about 2 s). Green: the stop goes on. Red: exit 2 with the failures, so the agent fixes the
  cause (Law 1). Loop guard: when the agent is already continuing because of this hook and the failure is the same, or
  after three sends in a row, the stop goes through with a note for the owner (a `systemMessage`, which Claude Code
  shows them). A run without a verdict (time-out) is said once, never a red.
- **Tests:** `npm run test:tools` (`tools/hooks/agent-hooks.test.mjs` for these hooks, `tools/hooks/hooks.test.mjs` for
  local CI and pre-push; in throwaway git repositories).
- **Turning them off** for one checkout: `"disableAllHooks": true` in `.claude/settings.local.json` (never committed).
- **The git pre-push hook** is a different thing (`sh tools/hooks/install.sh`, the owner's to run: it writes the git
  config every worktree shares): it runs the gates before every push
  and refuses a push to `main` whose tree local CI has not passed ([`local-ci.md`](local-ci.md)).

## 4. Skills and agents
- **Skills** ([`.claude/skills/`](../../.claude/skills/)), each with its trigger in its description:
  `/auto-ship` (the autonomous lane, [`autonomous-lane.md`](autonomous-lane.md)), `/auto-release` (is this ready for
  main? measured, then the ask), `/auto-verify` (after a push: did it hold?), `/auto-review` (an independent
  adversarial review by a fresh subagent), `/auto-roadmap` (take a `roadmap` issue and build it end to end), `/auto-roadmap-view` (read the roadmap: ready,
  waves, one task), `/auto-roadmap-add` (an idea, or a shaped task), `/auto-roadmap-edit` (change a task: requirements,
  horizon, links, split) ([`roadmap.md`](roadmap.md)),
  `/auto-fca` (add or change a component the FCA way), `/auto-boundary` (the five questions before crossing a
  boundary), `/auto-brief` (where are we, in 15 seconds), `/auto-close` (end a session, leave nothing behind),
  `/auto-triage` (prune the roadmap and the ideas inbox), `/auto-goal` (a `/goal` its evaluator can judge, that ends).
  **Every skill can be invoked by an agent,** not only by a typed command: none sets `disable-model-invocation`, and
  each description says when to use it (`G-AGENT-TOOLING`).
- **Agents** ([`.claude/agents/`](../../.claude/agents/README.md)): `fca-architect`, `reviewer`, `tui-fidelity`,
  `docs-governance`. None can invoke another agent: orchestration stays in the main session.

## 5. Every agent works in its own worktree (Law 9, ADR-014)
Several agents work in this clone at once, and you cannot see them. A worktree gives each one its own files, index and
branch; everything else is shared by every worktree: refs, the repository config, the stash, the git hooks and local
CI's verdicts (`<git common dir>/fleet-ci/`).
- **Start:** before the first edit, install, build or test, the `EnterWorktree` tool (in a session) or
  `claude --worktree <name>` (from a shell). Either makes `.claude/worktrees/<name>/` (gitignored) on a new branch from
  `origin/main` (Claude Code's default, `worktree.baseRef: fresh`), locks it for the session and moves the session
  there. Then `npm ci` in it (it never rewrites `package-lock.json`): the worktree sits inside the clone's folder, so
  without its own `node_modules` Node finds `typescript` and every `@fleet/*` package in the clone's checkout, and the
  gates and tests pass on stale code. Without either tool, `git worktree add .claude/worktrees/<name> -b <branch>
  origin/main` and work there, knowing the Stop hook will not follow you (below). Reading to answer a question needs no
  worktree; anything that writes does, however small or urgent.
- **Rules come from where the session started.** A session launched in the clone reads `CLAUDE.md`, `.claude/` and the
  hook scripts from the clone's own checkout, which no agent updates. When `origin/main` changed any of them since that
  checkout's base, the SessionStart hook says so, as of the last fetch (hooks use no network; after you fetch,
  `git diff --name-only <commit>...origin/main -- CLAUDE.md .claude tools/hooks`, with the commit `git worktree list`
  shows for the folder the session was launched in, tells you the same): then read `git show origin/main:CLAUDE.md`, and
  every rule or skill you use from `origin/main`, before you start. Updating the clone's checkout is the owner's
  (ADR-014, decision 6).
- **Subagents:** a subagent works in the worktree its parent names and counts as the parent's own (a reviewer may run
  `npm run verify` there, and the parent switches no branch under it). Subagents that write in parallel each get their own
  worktree (`isolation: "worktree"` on the Agent call) and run `npm ci` there before their first build or test, as any
  agent does: never a link to another worktree's `node_modules` (on 2026-12-23 `git worktree remove` followed one, and
  1,117 tracked files of the other were gone). They all share the session's scratchpad, so the brief of each, a
  reviewer's too, names a folder there that is its own: it writes nowhere else there, and removes that one folder by its
  full path, never by a wildcard (on 2026-12-22 two reviewers deleted other agents' files so).
- **Never touch what is not yours:** the clone's own checkout (no edit, `checkout`, `switch`, `reset`, `clean`,
  install or build there), another agent's worktree, branch, local CI run or test processes, the repository's git
  config, and `~/.fleet` (only the session-start hook reads anything there: its `node.lock`, to warn you). The stash
  is shared: set work aside with a WIP commit on your branch, never a bare `git stash`/`pop`. `git worktree list` and
  `git branch` show the others: leave them alone. A git error `Unable to create '….lock': File exists` means another
  agent holds that lock right now: wait and retry; if it is still there after a few minutes, tell the owner its path
  and age. Never delete a lock you did not create.
- **Ending a test process** (CLAUDE.md ⛔): only by exact pid, and only your own run's. Find it by the pids your run
  recorded or by its own unique temp folder (`fleet-e2e-XXXXXX`), and end it only while
  `ps -o lstart=,command= -p <pid>` shows the process your run started: it started before the pid was recorded, or its
  command names your run's folder (a dead pid is reused). Never by a prefix, name or marker that every agent's run
  shares.
- **Hooks:** the Stop and SessionStart hooks report on the session's own worktree, and name it: the one in their input's
  `cwd` when Claude Code locked it for this session (a `claude session <name> (pid … start …)` lock naming this
  session's `claude` process and its start time; an isolated subagent's worktree is locked `claude agent <id> (…)` with
  the same pid, and it is the subagent's, never counted), else the one worktree locked for this session when you stand
  elsewhere (another agent's worktree you are reading, the clone), else the folder the session was launched in
  (`hookRoot` in `tools/hooks/stop-gates.mjs`, which runs nothing in the folder you stand in, and needs git 2.36 or
  newer for `git worktree list -z` and a `ps` that takes `-o`, which Git Bash's lacks (not tried on Windows); without
  them it checks the launch folder). A lock tells honest sessions apart, not a hostile process. A red in the clone's own
  checkout is the owner's to hear about, not yours to fix. Claude Code's worktree tools rewrite `core.hooksPath` to the
  clone's absolute `tools/hooks` (seen 2026-12-17), so every push runs the `pre-push` of the clone's checkout.
- **Landing:** someone may reach `main` before you: fetch, rebase your branch on `origin/main`, and run local CI again
  for the new tree (Law 7) before `git push origin HEAD:main`.
- **To see your change run**, `npm run k8s -- env up` from your worktree ([`kubernetes.md`](kubernetes.md)): no clone, no
  ports to pick. The Docker commands below are only for a change to the Compose files themselves.
- **Production is behind a lock for what is typed by hand:** `npm run k8s -- kubectl …` and `… helm …` read it, and run nothing that could
  change it until a person typed its name at a terminal ([`kubernetes.md`](kubernetes.md) «By hand»). You have no terminal: ask the owner,
  and never make yourself one. The lock stops accidents, not somebody who calls `kubectl` itself. To try a recipe that names production,
  first change the namespace in it to an environment of your own, and leave out its `prod allow` and `export FLEET_PROD_ALLOWED` lines
  (they ask for a person, a test environment does not); and use a stand-in command only once `command -v` shows that it is
  the one that runs (in Git Bash a PATH entry is `/c/…`: one that begins with `C:/` is cut at the colon). To check a release: `prod look`.
- **Docker** ([ADR-012](../decisions/ADR-012-fleet-in-docker-and-the-master-datastores.md)): the image builds only from a
  clone whose `.git` is a folder (`deploy/docker/Dockerfile:32`), which no worktree has, and the clone's checkout is not
  yours. The compose projects `fleet-master` and `fleet-node`, with their images (`fleet-master-hub`,
  `fleet-node-node`), containers, network, volumes, ports and stores, are the owner's live Fleet (⛔), and a compose
  command without `-p` acts on them. First a clone: commit, then run (note the folder it prints first, since neither
  a shell variable nor the working folder outlives the call):
  ```sh
  t=${TMPDIR:-/tmp}; d=$(mktemp -d "${t%/}/fleet-docker-XXXXXX") && echo "$d" &&
    git clone --no-local --branch <your branch> <your worktree's path> "$d/fleet"
  ```
  Start every command below with `cd "<that folder>/fleet" &&`.
  - **A build check:** `docker build -f deploy/docker/Dockerfile --target hub -t fleet-check-<name>:hub .` (and
    `--target node`), never `docker compose build`; then `docker rmi` those tags.
  - **A test deploy**, in such a clone: every compose command is `docker compose -p <unique name> -f
    deploy/docker/compose.<…>.yml --env-file deploy/docker/.env …`, with the same `-f` files each time (`down`
    included; a test node on the test master's network goes down first), and an `.env` of its own there that sets
    `FLEET_PORT`, `FLEET_MONGO_PORT`, `FLEET_PG_PORT`, `FLEET_MASTER_NETWORK=<the test master's name>-master` (never
    `fleet-master`) and a `FLEET_HUB_URL` that is not the owner's hub. The shell wins over the `.env` for every variable
    the files read, so first `! env | cut -d= -f1 | grep -E '^(FLEET_|GEMINI_)'`, which prints any that leak and fails:
    chain the next command to it with `&&`. Before `up`, `… config` shows `name: <unique name>` and no network named
    `fleet-master`: a master's named network is `<the test master's name>-master`, not yet in `docker network ls`; a
    test node with `compose.node.local.yml` joins the one its test master made; a node alone has
    `<unique name>_default`. It shows every bind `source:` inside the clone, and published ports picked at random from
    20000-26999, which holds none of the owner's default ports (7300, 5432, 27017: free, so unseen by `lsof`, while
    their Fleet is down), each free now (`lsof -nP -iTCP:<port> -sTCP:LISTEN` prints nothing). Tests that read
    `FLEET_TEST_MONGO_URL` and `FLEET_TEST_PG_URL` (`@fleet/datastores`, the hub's `datastores.test.ts`) use such a
    project's stores (the dev override, under its `-p` and ports), never the owner's. End with `… down -v --rmi local`.
  - Last, remove the folder it printed (`fleet-docker-…`, not only its `fleet/`) by its exact path.
- **Cleanup** (`/auto-close`): only what you made. Your session's own worktree goes through `ExitWorktree` (`remove`,
  which refuses uncommitted or unmerged work) or Claude Code's exit prompt; another worktree you made,
  `git worktree remove <path>` when clean. Never `--force`.

**Wrong if:** `CLAUDE.md` passes 125 lines or no longer opens with the north star, a rule is stated in two homes that disagree, a hook prompts, blocks or
performs a ⛔ act, a skill is named other than `auto-*` or cannot be invoked by an agent, or an agent's edit lands in the clone's own checkout.
