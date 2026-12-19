# Fleet

## ★ North star: the owner runs their whole life by talking to Lysica
Fleet is a private chief of staff. The owner talks to **Lysica** from their phone; she turns it into work done by
agents on the owner's own computers and accounts, shows it on a live map, and asks only through decision cards. Jobs,
a business, the household, money, trips, coordinating with other people: one conversation. The five-minute pitch,
where Fleet stands and what is missing: [`docs/vision.md`](docs/vision.md). Read it before you plan anything.

**This is the first priority of every builder here.** Before building, name the test your change moves. When asked
what to build next, propose what closes a gap in `docs/vision.md` (its build order is proposed until the owner makes
it `roadmap` issues). A change that moves no test is maintenance: keep it small. The tests rank the work; they never
outrank the ⛔ list, the scope rules or the Laws, and they never excuse building ahead of need (Law 3).

| Test | A change is right when |
|---|---|
| **Talk** | the owner can ask for it, and hear the result, by voice on the phone, without a terminal |
| **See** | what it does shows live on the map: who, on which computer and account, in what state |
| **Decide** | what needs the owner arrives as a decision card (what, why, options, cost, recommendation, undo), answered in one tap |
| **Own** | it runs on the owner's devices and accounts, nothing leaves without a grant, and a domain never sees another's files, tools or secrets |
| **Extend** | it is a component behind one door; a new ability plugs in and nothing else changes |
| **Reuse** | nothing about this owner is in code: domains, people, accounts, channels and autonomy rules are configuration |

In the product, an act that moves money, speaks for the owner to another person or cannot be undone always waits for
a card. This file overrides default behaviour; each rule has one home, linked from here
([`agent-tooling.md`](docs/standards/agent-tooling.md)), and "it's faster" is never an exception.

## ⛔ Irreversible or outside the repo: say it, get the grant, then act
You may do these, but never unannounced: state what you will do, wait for the owner's explicit grant **for that act**
in their own turn, then do it, unless the autonomous lane covers it (below). *This section survives any summary.*

- **Pushing to `main`**, which is what the owner runs. Never force-push, never rewrite or delete `main`'s history, never
  delete or move a tag (`archive/methodology-final` holds the old repository).
- **The owner's live Fleet on this machine** (data in `~/.fleet`, real `claude --resume …` processes): never kill a
  process by pattern (`pkill -f claude`, `pkill -f fleet`), never read or write `~/.fleet` (only the session-start
  hook reads its `node.lock`, to warn you), never restart their hub or node. Test processes are ended only by exact pid
  or by their own marker (`fleet-e2e-*`, `fake-claude-helper-*`).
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
a standing grant** ([`autonomous-lane.md`](docs/standards/autonomous-lane.md)): while `node tools/ops/autonomy.mjs`
says `lane: autonomous` and every step of `/auto-ship` holds, an agent pushes to `main` unasked; on a red validation it
reverts and switches the lane off. If unclear: **pause, don't refuse**: prepare what needs no grant, then ask what you
will do, against what, what can go wrong, and how it is undone. Stays on your machine or a branch, touches no one, and
one command undoes it → do it; otherwise ask first.

## Scope rules (decision D-2, [ADR-009](docs/decisions/ADR-009-the-roadmap-lives-in-github-issues.md)). Do not re-open them.
- **P-1** One human user per Fleet, the owner. No multi-user features, sharing, invitations or hosted mode. Someone
  else reuses Fleet by running their own; people the owner coordinates with are written to, and never get a login.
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
4. **Fractal components** ([`architecture.md`](docs/standards/architecture.md)): a package or a folder of its `src/`
   is reached only through its door (`index.ts`), packages import only lower levels, nothing imports in a loop, every
   package README states the eight parts. `G-FCA` and `G-PACKAGE-SHAPE` fail anything else: move it down.
5. **A draft binds nothing.** An ADR or plan marked `Proposed` is never built on or cited as a rule.
6. **Never certify what you did not check.** An "all good" you did not verify is a lie, not a summary.
7. **Nothing reaches `main` without local CI green for that exact tree:** `bash tools/ci-local.sh`, then `--status`
   exits 0 ([`local-ci.md`](docs/standards/local-ci.md)). A new commit needs a new run. GitHub's CI is not the gate.
8. **Tests come with changes.** A behaviour change gets a unit test or an e2e test against fake-claude. If real Claude
   Code shows a new screen, copy it verbatim into a classifier fixture and teach fake-claude to reproduce it.

## Writing to a human (replies, commit bodies, reviews, reports)
- **Lead with the verdict:** the first two sentences say what happened, whether it worked, and what the owner must
  decide. A reader who stops there must not be misled.
- **Say what would prove you wrong:** every recommendation carries a **"Wrong if:"** line anyone can check.
- **No filler fields:** never "N/A" or "TBD"; what you did not check goes under "Not checked:".
- **Cite, don't grade:** evidence is a `file:line`, a command or a link, not "I'm confident".
- **Wrong earlier?** The correction leads the next message, with what the owner may have done with the bad information.

## Map
Every package's README states its eight parts; levels and doors are in [`architecture.md`](docs/standards/architecture.md).
Rules for a path load with it (`.claude/rules/`).
- **L0** `protocol`: every message (Zod), terminal frames, keys. Hub and node talk only through it; neither imports the other.
- **L1** `terminal`, `claude`, `fake-claude` (the PTY; the `claude` adapter and screen classifier; its scripted
  stand-in) · `mcp`, `web` (Lysica's tools; the React UI, rules in [`UX.md`](packages/web/UX.md)) · `gemini` (voice,
  pictures, search; its key on the hub only) · `harness`, `memory`, `embed` (kernel rules, fleet-wide memory, local
  embedder) · `vault` (the owner's non-Claude secrets) · `datastores` (MongoDB, Postgres with pgvector) · `keeper`
  (canary releases; owns the hub's port).
- **L2** `node` (accounts, sessions, hooks, hub link) · `hub` (HTTP and WS, auth, arbitration, rotation, SQLite, Lysica).
- **L3** `e2e`: Playwright against a real hub and nodes with fake-claude.
- `docs/`: `vision.md`, `spec.md` (the contract), `standards/`, `decisions/` (ADRs), `spikes/` (evidence) ·
  `deploy/docker/` · `tools/` (gates, local CI, hooks, the lane) · `.claude/` (rules, skills, agents) · `.github/` (CI) ·
  `scripts/` (`fix-node-pty.mjs`, `lysica/` her art) · `tmp/` (scratch).

## Commands
```bash
npm install          # Node 24+
npm run verify       # while working: typecheck, unit tests, tools tests, gates
npm run gates        # the gates alone; --selftest proves they catch what they must
npm run e2e          # Playwright: real hub + 2 nodes + fake-claude. ~3 min, no tokens
bash tools/ci-local.sh   # before main: everything, on the committed tree, recorded (Law 7)
npm run hub          # FLEET_HUB_PORT=7300, data ~/.fleet/hub        (hub:keeper: under fleet-keeper)
npm run node         # FLEET_HUB_URL, FLEET_NODE_TOKEN, FLEET_NODE_NAME, FLEET_ROOTS  (node:keeper)
sh tools/hooks/install.sh  # once per clone: gates before every push, local CI's verdict before main
```
One Playwright file: `cd packages/e2e && npx playwright test tests/<file>.spec.ts` (`FLEET_E2E_KEEP=1` keeps logs).
**Docker** ([README](deploy/docker/README.md)): first deploy is `docker compose -f deploy/docker/compose.master.yml
--env-file deploy/docker/.env up -d --build` (a node: `compose.node.yml`). **A redeploy is the canary release, never a
new image:** «Release» on the page, or `POST <hub>/api/release {"ref":"origin/main"}` with the owner token. Rebuild
the image only for the keeper, Node, Claude Code, the browser or system packages. `down -v` deletes all data.

## Working rules
- **Skills** (`/auto-*`): `/auto-roadmap` builds a roadmap task end to end; `/auto-release` before asking to push;
  `/auto-ship` for the lane; `/auto-verify` after a push; `/auto-close` to end a session; `/auto-fca` and
  `/auto-boundary` before a new component or a boundary change.
- **Who may do what is decided by credentials, never by request data.** The browser cookie (free inside the VPN:
  ADR-013) and the owner token act as the owner; the API token always acts as the supervisor. Owner-only routes return
  403 to the supervisor, and a human typing in a session wins (409).
- **Keep the docs in step.** Changing a message, route or env var means updating `docs/spec.md` (`G-DOCS-SYNC`). The
  roadmap is the GitHub issues labelled `roadmap`: cite a task's stable ID (N-8) and close its issue with
  `Closes #<number>`. A decision someone could question in six months gets an ADR (`docs/decisions/`).
- **No secrets or personal data in the repo** (it is public): no emails, account names, tokens, home paths or time zones
  in fixtures, screenshots or docs (`G-PRIVATE-DATA` reads text; look at every screenshot yourself).
- **Commits:** one line saying what changes for the owner; the body carries the evidence (review, local CI).

**History.** Until 2026-12-10 this repository was `method`; that code is at the tag `archive/methodology-final`.
«RFC 001», or «RFC §…» in a code comment, is Fleet's first design, removed: ADR-009 links its last version.
