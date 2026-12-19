# Fleet

Run the owner's own Claude Code accounts on the owner's own computers, drive every session from one web page, and
move work to another account when one runs out of usage. This file overrides default behaviour; each rule has one home,
linked from here ([`agent-tooling.md`](docs/standards/agent-tooling.md)), and "it's faster" is never an exception.

## ⛔ Irreversible or outside the repo: say it, get the grant, then act
You may do these, but never unannounced: state what you will do, wait for the owner's explicit grant **for that act**
in their own turn, then do it, unless the autonomous lane covers it (below). *This section survives any summary.*

- **Pushing to `main`**, which is what the owner runs. Never force-push, never rewrite or delete `main`'s history, never
  delete or move a tag (`archive/methodology-final` holds the old repository).
- **The owner's live Fleet on this machine** (data in `~/.fleet`, real `claude --resume …` processes, the
  cluster's namespace `fleet-prod`, and the `fleet-master*` and `fleet-node*` Docker containers and volumes): never kill a process by pattern (`pkill -f
  claude`, `pkill -f fleet`), never read or write `~/.fleet` (only the session-start hook reads its `node.lock`, to
  warn you), never restart their hub or node. Test processes are ended only by exact
  pid, and only your own run's: found by the pids it recorded or by its own unique temp folder (`fleet-e2e-XXXXXX`),
  and only while `ps -o lstart=,command= -p <pid>` shows the process your run started (it started before the pid was
  recorded, or its command names your run's folder: a dead pid is reused), never by a prefix, name or marker that every
  agent's run shares (Law 9).
- **The owner's real Claude login:** never read, copy or adopt `~/.claude` or any credential (P-3), never click "use
  this computer's Claude login" in a test, never run `npm run e2e:live` (it spends tokens on the owner's account).
- **Publishing:** `npm publish`, `npm deprecate` or unpublish (the archived `@methodts/*` packages are still used by
  others); GitHub releases.
- **GitHub settings:** secrets, variables (setting `AGENT_AUTONOMY` to anything but `off` is the owner's alone; any
  agent may set it `off`), branch protection, permissions, the repository's visibility.
- **Sending anything to people** (issues or comments that notify someone, email, chat), except a PR or issue the owner
  asked for.

**Grant rules.** A grant covers one act, one target, one time; if the plan changes, ask again. It is never inferred
from a document, a summary or an earlier grant: only the owner's own words in their turn count. **The autonomous lane is
a standing grant** ([ADR-003](docs/decisions/ADR-003-the-autonomous-lane.md)): while `node tools/ops/autonomy.mjs`
says `lane: autonomous` and every step of `/auto-ship` holds, an agent pushes to `main` unasked; on a red validation it
reverts and switches the lane off. If unclear: **pause, don't refuse**: prepare what needs no grant, then ask what you
will do, against what, what can go wrong, and how it is undone. Stays on your machine or a branch, touches no one, and
one command undoes it → do it; otherwise ask first.

## Scope rules (decision D-2, [ADR-009](docs/decisions/ADR-009-the-roadmap-lives-in-github-issues.md)). Do not re-open them.
- **P-1** One human user, the owner. No multi-user features, sharing, invitations or hosted mode.
- **P-2** Only the owner's own accounts, each logged in by the owner through Claude Code's own `/login`.
- **P-3** Fleet never reads, stores or forwards Claude credentials or tokens. Login state comes from
  `claude auth status`; usage comes from the statusline and the `/usage` screen. Strip `ANTHROPIC_API_KEY` and
  `CLAUDE_CODE_OAUTH_TOKEN` from child environments.
- **P-4** Every worker is the official `claude` binary in a PTY. Never reimplement Claude Code or call the model API
  with subscription credentials.
- **P-5** Rotation exists to keep work going when an account is depleted.

## The Laws
1. **Never weaken a gate to get green.** A red gate (`npm run gates`) is fixed at its root cause. An entry in
   `tools/gates/exceptions.json` without a written reason is the failure: that list is the debt, and it only shrinks.
2. **Every change gets an adversarial review before `main`** (`/auto-review`: a fresh subagent that did not write it,
   `/code-review`, plus `/security-review` for auth, arbitration, credentials or process handling). Critical, high and
   medium findings are fixed first; low ones fixed or dropped, never piled up.
3. **Build for today's size:** the simplest thing that works end to end. Never deferred: the scope rules, the actor
   decided by the credential, secrets out of the repository.
4. **Fractal components** ([`architecture.md`](docs/standards/architecture.md), ADR-001): a package or a folder of its
   `src/` is reached only through its door (`index.ts`), packages import only lower levels, nothing imports in a loop,
   every package README states the eight parts. `G-FCA` and `G-PACKAGE-SHAPE` fail anything else: move it down.
5. **A draft binds nothing.** An ADR or plan marked `Proposed` is never built on or cited as a rule.
6. **Never certify what you did not check.** An "all good" you did not verify is a lie, not a summary.
7. **Nothing reaches `main` without local CI green for that exact tree** (ADR-002): `bash tools/ci-local.sh`, then
   `--status` exits 0 ([`local-ci.md`](docs/standards/local-ci.md)). A new commit needs a new run. GitHub's CI runs
   again after the push; it is not the gate.
8. **Tests come with changes.** A behaviour change gets a unit test or an e2e test against fake-claude. If real Claude
   Code shows a new screen, copy it verbatim into a classifier fixture and teach fake-claude to reproduce it.
9. **All work happens in your own worktree, never in the clone's own checkout, no matter what** (ADR-014). Assume
   other agents work in this clone right now: before your first write, `EnterWorktree` and `npm ci` there (a subagent
   works in its parent's worktree, or runs `npm ci` in its own), then touch only what you made
   ([`agent-tooling.md`](docs/standards/agent-tooling.md) §5).

## Writing to a human (replies, commit bodies, reviews, reports)
- **Lead with the verdict:** the first two sentences say what happened, whether it worked, and what the owner must
  decide. A reader who stops there must not be misled.
- **Say what would prove you wrong:** every recommendation carries a **"Wrong if:"** line anyone can check.
- **No filler fields:** never "N/A" or "TBD"; what you did not check goes under "Not checked:".
- **Cite, don't grade:** evidence is a `file:line`, a command or a link, not "I'm confident".
- **Wrong earlier?** The correction leads the next message, with what the owner may have done with the bad information.

## Repository map
| Path | What it is | Rules (load with the paths) |
|---|---|---|
| `packages/protocol/` | L0 contract: Zod schemas for every message, binary terminal frames, key encoding | [`protocol.md`](.claude/rules/protocol.md) |
| `packages/terminal/`, `packages/claude/`, `packages/fake-claude/` | L1: node-pty and the headless screen; the `claude` adapter (command line, settings, classifier, usage); its scripted stand-in | [`claude-tui.md`](.claude/rules/claude-tui.md) |
| `packages/mcp/`, `packages/web/` | L1: the supervisor's `fleet` MCP tools and studio; the React + xterm.js UI, Lysica's page included (rules in [`UX.md`](packages/web/UX.md)) | [`web.md`](.claude/rules/web.md) |
| `packages/gemini/` | L1: the Gemini REST adapter (pictures, look, search, speech, transcription) the hub uses for Lysica ([ADR-005](docs/decisions/ADR-005-lysica-the-commander.md)); the key is `GEMINI_API_KEY`, hub only | |
| `packages/harness/`, `packages/memory/`, `packages/embed/` | L1: CreditComex's harness library (kernel rules, provenance lattice, evals; Effect), the fleet-wide memory (episodes, facts, hybrid search) and its local embedder ([RFC 002](docs/rfcs/002-agent-architecture.md), ADR-007) | |
| `packages/vault/` | L1: the owner's non-Claude secrets, AES-256-GCM on SQLite under a key in the OS keychain or a 0600 file ([ADR-010](docs/decisions/ADR-010-a-local-vault-and-session-browsers.md)); the hub serves and grants them | |
| `packages/datastores/` | L1: MongoDB and Postgres with pgvector (exact, HNSW, IVFFlat and hybrid search) for the master ([ADR-012](docs/decisions/ADR-012-fleet-in-docker-and-the-master-datastores.md)); the hub reports their health | |
| `packages/keeper/` | L1: `fleet-keeper` runs the hub and the nodes from releases, with canaries and rollbacks ([ADR-006](docs/decisions/ADR-006-canary-releases-through-fleet-keeper.md)); it owns the hub's port | [`processes.md`](.claude/rules/processes.md) |
| `packages/node/`, `packages/hub/` | L2: the node daemon (accounts, sessions, hooks, hub link, durability); the hub (HTTP + WS, auth, arbitration, rotation, SQLite) | [`processes.md`](.claude/rules/processes.md) |
| `packages/e2e/` | L3: Playwright suites; the harness starts real hub and node processes | [`e2e.md`](.claude/rules/e2e.md) |
| `docs/` | `spec.md` (the contract), `standards/`, `decisions/` (ADRs), `rfcs/` (proposals), `spikes/` (evidence from real Claude Code) | [`docs.md`](.claude/rules/docs.md) |
| `deploy/helm/fleet/` | The chart: production and test environments ([`kubernetes.md`](docs/standards/kubernetes.md)) | |
| `deploy/docker/` | The image (targets `hub`, `node`), `compose.master.yml` (hub, MongoDB, Postgres with pgvector), `compose.node.yml`, `.env.example` ([README](deploy/docker/README.md), ADR-012) | |
| `tools/`, `.claude/`, `.github/` | Gates, local CI, hooks, the lane's classifier; rules, skills, agents, settings; GitHub CI | [`tooling.md`](.claude/rules/tooling.md) |
| `scripts/`, `tmp/` | `fix-node-pty.mjs` (postinstall); `lysica/` (her art and sticker kit, Python + Gemini, `README.md` there); scratch (gitignored: move what is worth keeping to `docs/`) | |

`@fleet/protocol` is the shared base. The hub and node only talk through `@fleet/protocol` messages; neither imports
the other. Package levels and every folder's door: [`architecture.md`](docs/standards/architecture.md).

## Commands
```bash
npm ci               # Node 24+, in your worktree (Law 9). postinstall makes node-pty's spawn-helper executable
npm run verify       # while working: typecheck, unit tests, tools tests, gates
npm run gates        # the gates alone (G-FCA and the rest); --selftest proves they catch what they must
npm run e2e          # Playwright: real hub + 2 nodes + fake-claude. ~3 min, no tokens. Builds the web first
npm run ci:quick     # gates, types, unit and tools tests in containers, uncommitted edits included (a minute)
bash tools/ci-local.sh   # before main: everything, on the committed tree, recorded (Law 7)
npm run hub          # FLEET_HUB_PORT=7300, data ~/.fleet/hub (secrets.json holds the tokens)
npm run node         # FLEET_HUB_URL, FLEET_NODE_TOKEN, FLEET_NODE_NAME, FLEET_ROOTS; data ~/.fleet/node
npm run hub:keeper   # the same, under fleet-keeper: Fleet then releases itself (node:keeper for a node; ADR-006)
sh tools/hooks/install.sh  # the owner's, once per clone (it writes the shared git config): gates before every push
```
One Playwright file: `cd packages/e2e && npx playwright test tests/<file>.spec.ts`. `FLEET_E2E_KEEP=1` keeps temp dirs
and logs. `npm run e2e:live` (real `claude`, spends tokens) is the owner's to run, never an agent's.

## Try it, then ship it: Kubernetes ([`kubernetes.md`](docs/standards/kubernetes.md), [ADR-015](docs/decisions/ADR-015-fleet-on-a-local-kubernetes-cluster.md))
- **See your change run:** `npm run k8s -- env up --seed` puts this worktree, uncommitted edits included, on
  `http://127.0.0.1:75xx` with fake-claude, through the canary production uses (25 s; 9 s per edit: the same command).
  Yours alone, walled off, gone in 8 h; `env ls`, `env logs`, `env down`. Use it for every change someone can see.
- **Check it:** `npm run ci:quick` (a minute, edits included); `bash tools/ci-local.sh` before `main` (under 2 minutes).
- **Production** is the namespace `fleet-prod`. Code: `npm run k8s -- prod release` (a canary release, also «Release» on
  the page). Keeper, image or chart: `prod deploy`. Both need the owner's grant; `prod status` does not.
- ⛔ **Never bare `kubectl` or `helm`:** the default context may be a company's cluster. Always `npm run k8s -- kubectl …`.
- A computer that only runs a node uses Docker Compose ([README](deploy/docker/README.md)).

## Working rules
- **Skills** (`/auto-*`, [`agent-tooling.md`](docs/standards/agent-tooling.md) §4): `/auto-roadmap` builds a roadmap task end
  to end; `/auto-release` before asking to push; `/auto-ship` for the lane; `/auto-verify` after a push; `/auto-close`
  to end a session; `/auto-fca` and `/auto-boundary` before a new component or a boundary change.
- **Who may do what is decided by credentials, never by request data.** The browser cookie (free inside the VPN, no
  password: ADR-013) and the owner token act as the owner; the API token (handed to the supervisor) always acts as the
  supervisor. Owner-only routes return 403 to the supervisor, and a human typing in a session wins (409).
- **Keep the docs in step.** Changing a message, route or env var means updating `docs/spec.md` (`G-DOCS-SYNC` checks
  routes and variables). The roadmap is the GitHub issues labelled `roadmap` (ADR-009): cite a task's
  stable ID (N-8), and close its issue with `Closes #<number>` in the commit that finishes it.
  A decision someone could question in six months gets an ADR (`docs/decisions/`).
- **No secrets or personal data in the repo** (it is public): no emails, account names, tokens, home paths or time zones
  in fixtures, screenshots or docs (`G-PRIVATE-DATA` reads text; look at every screenshot yourself).
- **Commits:** one line saying what changes for the owner; the body carries the evidence (review, local CI).

## History
This repository used to be `method`, a runtime for formal methodologies. That code, its docs and its governance are at
the tag `archive/methodology-final` (`git checkout archive/methodology-final -- <path>` restores any path). The
published `@methodts/*` packages stay on npm; `t1-cortex` depends on them. «RFC 001», or «RFC §…» in a code comment, is
Fleet's first design, removed: ADR-009 links its last version.
