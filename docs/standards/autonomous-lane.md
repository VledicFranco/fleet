# The autonomous lane: what an agent may push to main without asking, and how

Decided by the owner on 2026-12-11 (ADR-003, whose text moved here; its last version is `git show b0e037b2:docs/decisions/ADR-003-the-autonomous-lane.md`); it ships switched off.
The procedure is `/auto-ship`; the classifier is
`tools/ops/autonomy.mjs`. CLAUDE.md's ⛔ list still holds for everything this page does not name.

## 1. The idea
A change a script classifies as *standard* (it touches no rule, no check, no dependency and none of the code or tests
that hold the scope rules), that a reviewer who did not write it found clean, and whose tree local CI passed, may be
pushed to `main` and validated **without asking the owner**. Everything else goes to the owner as before. «Confident»
here is never how sure an agent feels: it is this list of facts, each read by a command.

## 2. Eligibility: `node tools/ops/autonomy.mjs`
Exit 0 (`lane: autonomous`) only when all of these hold for `origin/main..HEAD`; otherwise it prints each reason.
- **The switch:** the repository variable `AGENT_AUTONOMY` reads exactly `on`. Unset or unreadable: closed. It ships
  **off**; only the owner turns it on (`gh variable set AGENT_AUTONOMY --body on`), in their own turn.
- **A fast-forward:** `HEAD` contains `origin/main`. The lane never force-pushes.
- **Names the owner's disk could fold:** a path outside plain ASCII, another spelling of a held test, or any
  path or folder with two spellings that differ only in case in the change's tree, goes to the owner (APFS folds case,
  and more: whichever spelling git writes last would win there, unseen by review and CI).
- **No path the lane must not change** (matched whatever the case): `CLAUDE.md` (any), `.claude/`, `.github/`,
  `.gitattributes`, `.gitmodules` (and any submodule), `tools/`, `scripts/`, `docs/vision.md`, `docs/standards/`, `docs/decisions/`,
  `docs/spikes/`, `docs/rfcs/*` and `docs/research/*` (removed: ADR-009, `docs/decisions/README.md`); any
  `package.json`, the lockfile, `.npmrc`; the hub's `auth/`, all of `api/` (which routes are owner-only, arbitration
  and audit wiring, the supervisor's charter), `rules/arbitration.ts` and `rules/index.ts`; the hub's, the node's
  and the MCP server's `main.ts`, the hub's and the node's `config.ts` and the hub's `parts.ts` (bind address, data dir, roots,
  which binary every worker is, limits, wiring, which tools the supervisor gets; a setting that `STARTS` in the classifier's test
  names, read from the environment in a file that is not the owner's, turns that test red); what holds the plugins (the hub's `plugins/`, `@fleet/plugin-kit`, the node's
  `daemon/reader.ts`: ADR-017); what is done without asking the owner (the hub's `standing-rules/` and `rule-ports.ts`, `@fleet/protocol`'s
  `rules.ts`, `@fleet/mcp`'s `rules.ts`: H-10); `@fleet/mcp`'s `tools.ts` and `plugins.ts`; `@fleet/claude`'s `launch.ts` and `cli.ts`; the node's `accounts/dirs.ts`; `@fleet/terminal`'s
  `proctree.ts`, `winstop.ts` and `winnative.ts` (which processes Fleet may signal, and on Windows end), and so the node's `workdirs/git.ts` (the same for the git it ends:
  its process group, on Windows only the exact pids git started; and git run with no hook script and none of Fleet's or
  Claude's variables), `workdirs/worktree-rules.ts` (the owner's rule for what a removal deletes with a session's
  own worktree: the six rebuildable names and the verdict; N-7, ADR-025) and `workdirs/repo-settings.ts` (which
  settings a repository may bring for that git to work in it); the e2e harness, its Playwright config,
  the live suite, and the scripted scenarios (`src/scenarios/` of `@fleet/e2e`, their spec, `false-acts.spec.ts`, which proves on a real hub how they are judged, and
  `experiment.config.ts`, which repeats them):
  the exam Lysica's rules and tools are judged by is never hers to change.
- **Held tests** (the list is `HELD_TESTS` in `tools/ops/autonomy.mjs`): the tests that hold the rules (among them the
  `hygiene`, `platform` and `supervisor` e2e specs, the auth, rules, routes, launch and classifier unit tests, the hub's
  `main.test.ts`, which holds where the hub listens, and the node's `daemon/reader.test.ts`, which holds the reader's
  lockdown that `daemon/launch.ts` and `daemon/rpc.ts` keep in the lane) may gain a new sibling, never change; no test
  file is deleted.
- **Readable:** git is read with `-z`, unquoted, uncoloured, without replace refs, external diff, textconv or hidden
  submodules; a binary change (one no diff can count) goes to the owner.
- **Also owner-only:** the doors that re-export the code above (`claude`'s and `terminal`'s `src/index.ts`, the node's
  `accounts/index.ts`), the e2e browser helpers (`src/ui.ts`) and the root `tsconfig.json`.
- **In the lane, but the reviewer checks them as rules** (the list is `ATTENTION` in `tools/ops/autonomy.mjs`): the
  node's `daemon/launch.ts` (it builds the supervisor's `allowedTools` and MCP config, which carries the API token, and
  keeps a reader's lockdown, `sealed`: no tools, no MCP server, no history, which `daemon/reader.ts` relies on, ADR-017
  §10, and switches Claude Code's own memory off for the supervisor, ADR-022), `daemon/daemon.ts` (it hands `launch.ts`
  the hub's values, the token among them, and a reader's `sealed`, and keeps each session's result), `daemon/restart.ts`
  (a revive and a handoff rebuild that MCP config, with the token, and `allowedTools`), `daemon/extras.ts` (the
  supervisor's MCP server, with the token), `daemon/update.ts` (when a node stops its sessions to update),
  `session/managed-session.ts` (it writes that MCP config and passes `allowedTools` to claude) and `session/signals.ts`
  (when a node may restart under a session, and whether a node release passes its canary); `daemon/worktrees.ts` and
  `workdirs/worktree.ts` (when a session's own git worktree is deleted in the owner's repositories, and that only a
  clean, merged one goes, never by force or through a link; what may go with it is `workdirs/worktree-rules.ts`,
  owner-only; N-7, ADR-025) and `resources/windows.ts` (on Windows its reading of every process decides which pids
  `workdirs/git.ts` ends: the clock git's start is read on, and a parent that started after its child is not its
  parent); fake-claude (the switches the hygiene suite relies on) and `@fleet/mcp`'s `client.ts` (what each supervisor
  tool sends to the hub); the token's path: the hub's `fleet/keeper.ts` (it builds Lysica's launch, the token and her
  charter, and sends it on her spawn, revive and handoff), `lysica/keep.ts` (`isLysica` picks the session that gets it)
  and `fleet/hub.ts` (its handoff hands it to the node), and the node's `daemon/saved.ts` (it writes each session's MCP
  config, the token inside, to `state.json`); and where a reader's lockdown is asked for and kept:
  `daemon/account-book.ts`, `daemon/rpc.ts` (no session call but spawn and kill reaches a reader), `session/note.ts`
  (no note of Fleet's is typed into one) and `session/typing.ts` (from its text on, a reader's screen decides nothing). The classifier names them in `attention` lines, which go into the review
  brief.
- **Code that holds the supervisor's API token, MCP config or allowed tools, or a reader's lockdown, takes its list
  with it:** a change that moves such code into another file adds that file to `ATTENTION` (or `OWNER_ONLY`) in the same
  change, which makes it the owner's. The classifier's tests (`LANE AC-4`) scan every source file under `packages/` for
  the words in `WIRING` (`tools/ops/autonomy.mjs`): the token, `mcpConfig`, `allowedTools`, a reader's lockdown where it
  is asked for (`sealed:` with any value but `false`, on its line or a later one, its key quoted or not, or `sealed` written
  short, `{ model, sealed }`) or read (`.sealed`, `s["sealed"]`, `sealed()`), and the names of the functions that carry
  them into `daemon/launch.ts`, called or imported.
  They fail on a file with such a line, outside a comment (a comment is what TypeScript's parser reads as one: `//` in
  JSX text is text, and the code after it is code), that no list names; the few that hold one on neither list are
  named there, each with its reason and its count of such lines.
  That count is pinned: a change that adds or removes such a line in a named file, or moves or deletes the file, fails
  local CI until the owner re-pins it (an owner change in `tools/ops/autonomy.test.mjs`). It is a word scan: code that
  does the same under other names is not seen, such as the choice of the session that gets the token (`isLysica` in
  `lysica/keep.ts`) or the handoff that carries it (`fleet/hub.ts`). Those files are on `ATTENTION` by name; such code
  in a file on no list has no attention line, and the independent review of the diff (§3) is what judges it. Whether a
  file joins a list is the owner's call.
- **Size:** at most 800 lines added and removed.
- **Local CI:** `bash tools/ci-local.sh --status` is green for `HEAD`.

## 3. The protocol (`/auto-ship`), its evidence in the commit body
1. **Mandate:** the owner asked for this work in their own words (their turn, or a `roadmap` task they
   named in it). An issue is not a mandate by itself, whoever its author is: agents file issues from the owner's
   account (ADR-009). Quote the owner, and for a roadmap task the issue text they confirmed.
2. **Classifier:** exit 0; its output goes in the commit body.
3. **Independent review** by a fresh subagent that did not write the change (`/auto-review`): nothing critical, high or
   medium open.
4. **Local CI** green for the final tree (a review fix means a new run).
5. **Push:** `git push origin HEAD:main`, never forced. The pre-push hook checks the gates and the verdict again.
6. **Validate:** `/auto-verify` (GitHub's CI on the pushed commit green, nothing unexpected on `main`).
7. **On red:** `git revert` the pushed commits on a branch from `origin/main` in your worktree (Law 9), run local CI on
   the revert (`FLEET_CI_NO_WAIT=1`: a red `main` does not queue for its turn), push it (the revert only puts back
   what was on `main`), switch the lane off (`gh variable set AGENT_AUTONOMY --body off`), reopen the issues the
   reverted commits closed, and tell the owner what happened. The forward fix is the owner's.

## 4. What never goes through the lane
Everything CLAUDE.md's ⛔ list names: touching the owner's live Fleet or `~/.claude`, spending tokens (`e2e:live`),
publishing to npm, GitHub settings, secrets and tags, history rewrites, and turning the switch on.

## 5. How it widens
After 20 lane pushes the owner may widen one rule, citing how they fared (reverted or fixed within 7 days, against the
owner's own pushes over the same weeks). A rule is narrowed at once, by anyone, when a lane push is reverted because of
it.

**Wrong if:** a lane push touched a path §2 refuses, or lane pushes are reverted more often than the owner's own.
