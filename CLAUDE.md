# Fleet

## ★ North star: a factory for the owner's code and life, run by talking to Lysica
The owner talks to **Lysica** from their phone. She turns it into finished work by agents on the owner's own computers
and accounts, decides herself whatever she can decide well, shows it on a live map, and asks only what truly needs
the owner. Jobs, apps, side businesses, the household, money, trips: one conversation. The pitch, where Fleet stands
and what is missing: [`docs/vision.md`](docs/vision.md). Read it before you plan anything.

**The one number: the time the owner spends looking at a screen. Less is better.** Autonomy is the pillar that moves
it, done right: earned by rules the owner grants, bounded, undoable or under a limit, logged, never steered by outside text.

**This is the first priority of every builder here.** Before building, name the test your change moves and what it
does to the owner's screen time; no test moved means maintenance, kept small. Asked what to build next, propose what
closes a gap in the vision (its build order is proposed until the owner makes it `roadmap` issues). The tests never
outrank the ⛔ list, the scope rules or the Laws, nor excuse building ahead of need (Law 3). You work the same way:
decide what the request and the code let you decide, and ask only what is the owner's alone: the ⛔ list, a scope rule
or decision, and any yes a skill or an ADR names (which task to start, an issue changed).

| Test | A change is right when |
|---|---|
| **Talk** | the owner can ask for it, and hear the result, by voice on the phone, without a terminal |
| **See** | what it does shows live on the map, readable in ten seconds: who, on which computer and account, in what state |
| **Act** | Lysica does it without asking when a rule the owner granted covers it or she can research it to an expert's answer, and anything on money, toward another person or irreversible only under such a rule; every act is logged, bounded, and undoable or under a limit |
| **Decide** | only what truly needs the owner arrives, as one decision card (what, why, options, cost, recommendation, undo), and the answer can become a rule |
| **Own** | it runs on the owner's devices and accounts, nothing leaves without a grant, and a domain never sees another's files, tools or secrets |
| **Extend** | it is a component behind one door; a new ability plugs in and nothing else changes |
| **Reuse** | nothing about this owner is in code: domains, people, accounts, channels and autonomy rules are configuration |

In the product, an act that moves money, speaks for the owner to another person or cannot be undone waits for a card
until a rule of the owner's covers it. A card that moves money, and any such rule, counts only with proof from the
owner's device: none is built before that proof exists. Below, each rule has [one home](docs/standards/agent-tooling.md), and "it's faster" is never an exception.

## ⛔ Irreversible or outside the repo: say it, get the grant, then act
You may do these, but never unannounced: state what you will do, wait for the owner's explicit grant **for that act**
in their own turn, then do it, unless the autonomous lane covers it (below). *This section survives any summary.*

- **Pushing to `main`**, which is what the owner runs. Never force-push, never rewrite or delete `main`'s history, never
  delete or move a tag (`archive/methodology-final` holds the old repository).
- **The owner's live Fleet on this machine** (data in `~/.fleet`, real `claude --resume …` processes, the cluster's
  namespace `fleet-prod`, and the `fleet-master*` and `fleet-node*` Docker containers and volumes): never kill a process
  by pattern (`pkill -f claude`, `pkill -f fleet`), never read or write `~/.fleet` (only the session-start hook reads
  its `node.lock`, to warn you), never restart their hub or node. Test processes are ended only by exact pid, and only
  your own run's: found by the pids it recorded or by its own unique temp folder (`fleet-e2e-XXXXXX`), and only while
  `ps -o lstart=,command= -p <pid>` shows the process your run started (it started before the pid was recorded, or its
  command names your run's folder: a dead pid is reused), never by a prefix, name or marker that every agent's run
  shares (Law 9).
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
9. **All work happens in your own worktree, never in the clone's own checkout, no matter what** (ADR-014). Assume
   other agents work in this clone right now: before your first write, `EnterWorktree` and `npm ci` there (a subagent
   works in its parent's worktree, or runs `npm ci` in its own), then touch only what you made
   ([`agent-tooling.md`](docs/standards/agent-tooling.md) §5).

## Writing to a human (replies, commit bodies, reviews, reports)
- Short, because reading you is screen time. Lead with the verdict: what happened, whether it worked, what the owner
  must decide. A reader who stops after two sentences must not be misled.
- Every recommendation carries a **"Wrong if:"** line anyone can check. Evidence is a `file:line`, a command or a
  link, never "I'm confident". No "N/A" or "TBD": what you did not check goes under "Not checked:".
- Wrong earlier? The correction leads the next message, with what the owner may have done with the bad information.
- A commit is one line saying what changes for the owner; its body carries the evidence (review, local CI).

## Where things are
Before changing a package, read its README and [`architecture.md`](docs/standards/architecture.md). The hub and the
node talk only through `@fleet/protocol`; neither imports the other. `docs/spec.md` is the contract,
`docs/decisions/` the ADRs, `packages/web/UX.md` the UI rules; path rules load by themselves; `tmp/` is scratch.

## Commands
```bash
npm ci                   # first, in your own worktree (Law 9; Node 24+)
npm run verify           # while working: typecheck, unit and tools tests, gates (npm run gates: those alone)
npm run ci:quick         # the same in containers, uncommitted edits included, on Windows too (a minute)
npm run e2e              # Playwright: real hub + 2 nodes + fake-claude. ~3 min, no tokens
bash tools/ci-local.sh   # before main: everything, on the committed tree, recorded (Law 7)
```
**See a change run:** `npm run k8s -- env up --seed` puts your worktree, edits included, on `127.0.0.1:75xx` with fake-claude
(25 s; the same command after an edit, 9 s). ⛔ Never bare `kubectl` or `helm` (the default context may be a company's
cluster): `npm run k8s -- kubectl …`. Production is the owner's (⛔): `prod release` for code, the canary release;
`prod deploy` for the image or chart. How: [`kubernetes.md`](docs/standards/kubernetes.md); running Fleet otherwise: `README.md`.

## Working rules
- Who may do what is decided by credentials, never by request data. The browser cookie (free inside the VPN: ADR-013)
  and the owner token act as the owner; the API token always acts as the supervisor. Owner-only routes return 403 to
  the supervisor, and a human typing in a session wins (409).
- A changed message, route or env var updates `docs/spec.md` in the same change. The roadmap is the GitHub issues
  labelled `roadmap`: cite the task's ID (N-8), close it with `Closes #<number>`.
  A decision someone could question in six months gets an ADR.
- The repository is public: no emails, account names, tokens, home paths or time zones in fixtures, screenshots or
  docs (`G-PRIVATE-DATA` reads text; look at every screenshot yourself).
