#!/usr/bin/env bash
# Local CI: the verification a commit passes before it reaches main (CLAUDE.md, Law 7; ADR-002). It runs, on the
# owner's machine, every check this repository has, against exactly one committed tree, in a temporary worktree:
# your checkout is never touched, and uncommitted changes are not what it verifies.
#
#   bash tools/ci-local.sh                  verify HEAD
#   bash tools/ci-local.sh <ref>            verify another commit
#   bash tools/ci-local.sh --pr <N>         verify pull request N merged with the current origin/main
#   bash tools/ci-local.sh --status [<ref>] exit 0 only when that commit's tree has a green run on this machine
#   bash tools/ci-local.sh --no-e2e         skip the browser suite: the verdict is then "partial", never green
#   bash tools/ci-local.sh --post           also post a "local-ci" commit status on GitHub, if the commit is there
#   bash tools/ci-local.sh --keep           keep the worktree and the logs
#   bash tools/ci-local.sh --containers     every check at once, in Linux containers (tools/ci/run.mjs; Windows always)
#
# Steps, in order (a red one does not stop the rest, so one run shows everything): install (npm ci), the gates'
# self-tests, the gates (G-FCA and the rest), typecheck, unit tests, tools tests, the web build, and the Playwright
# suite against fake-claude (no tokens). Each runs in its own process group with a time limit, with your tokens and
# Fleet's secrets removed from its environment, and with nothing of the owner's live Fleet in reach (temporary dirs).
#
# The verdict is recorded per tree in <git dir>/fleet-ci/<tree>.json, so an amend or rebase that lands on the same
# tree keeps it, and any change to the tree needs a new run. tools/hooks/pre-push refuses a push to main whose tree
# has no green record. GitHub's CI (.github/workflows/ci.yml) runs the same checks again on Ubuntu after the push.
set -uo pipefail

usage() { sed -n '6,14p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
MODE=run REF="" PR="" E2E=1 POST=0 KEEP=0 CONTAINERS=0
while [ $# -gt 0 ]; do
	case "$1" in
	--status) MODE=status ;;
	--pr) shift; PR="${1:-}"; case "$PR" in '' | *[!0-9]*) usage ;; esac ;;
	--no-e2e) E2E=0 ;;
	--post) POST=1 ;;
	--keep) KEEP=1 ;;
	--containers) CONTAINERS=1 ;;
	-h | --help) usage ;;
	-*) usage ;;
	*) [ -z "$REF" ] && REF="$1" || usage ;;
	esac
	shift
done

die() { echo "local-ci: $*" >&2; exit 2; }
REPO="$(git rev-parse --show-toplevel 2>/dev/null)" || die "run it inside the repository"
cd "$REPO" || exit 2
GIT_COMMON="$(cd "$(git rev-parse --git-common-dir)" && pwd)"
RECORDS="$GIT_COMMON/fleet-ci"
mkdir -p "$RECORDS"

# post <sha> <verdict> [<steps>]: the verdict as a commit status on GitHub, if the commit is there.
post() {
	if ! command -v gh >/dev/null; then echo "local-ci: --post needs gh; nothing posted"
	elif ! git branch -r --contains "$1" 2>/dev/null | grep -q 'origin/'; then echo "local-ci: ${1:0:7} is not on GitHub yet; nothing posted (push it, then run --post again)"
	else
		local state=failure; [ "$2" = pass ] && state=success
		gh api -X POST "repos/{owner}/{repo}/statuses/$1" -f state="$state" -f context=local-ci \
			-f description="$2 on $(uname -s) $(uname -m)" >/dev/null &&
			echo "local-ci: posted status local-ci=$state on ${1:0:7}"
	fi
}

# --- --status: is this commit's tree green? -------------------------------------------------------------------
if [ "$MODE" = status ]; then
	[ -n "$PR" ] && die "--status takes a ref, not --pr"
	SHA="$(git rev-parse --verify -q "${REF:-HEAD}^{commit}")" || die "no such commit: ${REF:-HEAD}"
	TREE="$(git rev-parse "$SHA^{tree}")"
	REC="$RECORDS/$TREE.json"
	if [ ! -f "$REC" ]; then echo "local-ci: no run for ${SHA:0:7}'s tree (${TREE:0:7}): bash tools/ci-local.sh ${REF:-HEAD}"; exit 1; fi
	node -e '
		const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
		const ago = Math.round((Date.now() - Date.parse(r.at)) / 60000);
		console.log(`local-ci: ${r.verdict} for tree ${r.tree.slice(0, 7)} (commit ${r.commit.slice(0, 7)}), ${ago} min ago${r.verdict === "pass" ? "" : ": " + r.steps.filter((s) => s.result !== "pass").map((s) => `${s.name} ${s.result}`).join(", ")}`);
		process.exit(r.verdict === "pass" ? 0 : 1);
	' "$REC"
	exit $?
fi

# --- in containers: every check at once (tools/ci/run.mjs) -----------------------------------------------------------
# On Windows always (the tests need a POSIX system); elsewhere with --containers. The verdict is recorded the same way.
case "$(uname -s)" in MINGW* | MSYS* | CYGWIN*) CONTAINERS=1 ;; esac
if [ "$CONTAINERS" = 1 ]; then
	command -v docker >/dev/null || die "docker is required (docs/standards/local-ci.md)"
	if [ -n "$PR" ]; then
		git fetch -q --no-tags origin "+refs/heads/main:refs/remotes/origin/main" "+refs/pull/$PR/head:refs/remotes/origin/pr/$PR" || die "fetch failed"
		MERGE="$(mktemp -d "${TMPDIR:-/tmp}/fleet-ci-XXXXXX")" || die "could not create a temporary folder"
		trap 'git worktree remove --force "$MERGE" >/dev/null 2>&1; rm -rf "$MERGE"' EXIT
		trap 'exit 130' INT TERM
		# No hooks: with a relative core.hooksPath they would be the pull request's, run here, outside any container.
		git -c core.hooksPath=/dev/null worktree add -q --detach "$MERGE" "origin/pr/$PR" || die "could not create the worktree"
		git -C "$MERGE" -c core.hooksPath=/dev/null -c user.name=local-ci -c user.email=local-ci@example.com merge -q --no-edit origin/main >/dev/null 2>&1
		MERGED=$?
		REF="$(git -C "$MERGE" rev-parse HEAD)"
		git worktree remove --force "$MERGE" >/dev/null 2>&1 # this run's own, never a prune (ADR-014)
		trap - EXIT INT TERM
		[ "$MERGED" = 0 ] || die "PR #$PR does not merge cleanly with origin/main: merge main into it first"
	fi
	# Named once: a commit made while this runs is not what was verified, nor what --post reports on.
	REF="$(git rev-parse --verify -q "${REF:-HEAD}^{commit}")" || die "no such commit"
	ARGS=("$REF")
	[ "$E2E" = 0 ] && ARGS+=(--quick)
	node "$REPO/tools/ci/run.mjs" "${ARGS[@]}"
	CODE=$?
	if [ "$POST" = 1 ]; then post "$REF" "$([ "$CODE" = 0 ] && echo pass || echo fail)"; fi
	exit "$CODE"
fi

# --- prerequisites ---------------------------------------------------------------------------------------------
command -v node >/dev/null || die "node is required"
command -v npm >/dev/null || die "npm is required"
command -v perl >/dev/null || die "perl is required (process groups and time limits)"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 24 ] || die "node 24 or newer is required (this is $(node --version))"

TMP_BASE="${TMPDIR:-/tmp}"
WT="$(mktemp -d "${TMP_BASE%/}/fleet-ci-XXXXXX")" || die "could not create a temporary folder"
LOGS="$WT.logs"
mkdir -p "$LOGS"

# The step running now (its process group) and its time-limit watchdog. When a step ends, and when a run is
# interrupted (Ctrl-C, SIGTERM) before anything is removed, whatever is left in that group gets TERM, then KILL after
# 5 s. Processes that start their own session (node-pty's shells, a detached browser) are outside the group: their
# parents (the e2e harness, Playwright) end them on that TERM.
CUR_PGID="" CUR_DOG=""
stop_current() {
	if [ -n "$CUR_PGID" ] && kill -0 -"$CUR_PGID" 2>/dev/null; then
		kill -TERM -"$CUR_PGID" 2>/dev/null
		for _ in 1 2 3 4 5; do kill -0 -"$CUR_PGID" 2>/dev/null || break; sleep 1; done
		kill -0 -"$CUR_PGID" 2>/dev/null && kill -KILL -"$CUR_PGID" 2>/dev/null
	fi
	# The watchdog goes last: while the step's group might still be alive, it is what ends it if this run dies now.
	# KILL, because it has nothing to clean up and could have inherited an ignored TERM.
	[ -n "$CUR_DOG" ] && kill -KILL "$CUR_DOG" 2>/dev/null
	CUR_PGID="" CUR_DOG=""
}
cleanup() {
	trap '' INT TERM HUP # a second Ctrl-C must not stop the cleanup halfway
	stop_current
	if [ "$KEEP" = 1 ]; then echo "local-ci: kept $WT and $LOGS"; return; fi
	# This run's entry only, never a prune: that drops every unlocked entry whose folder this machine cannot see, a
	# container's run or, seen from a container, every worktree of the host (ADR-014).
	git -C "$REPO" worktree remove --force "$WT" >/dev/null 2>&1 || { rm -rf "$WT"; git -C "$REPO" worktree remove --force "$WT" >/dev/null 2>&1; }
	rm -rf "$LOGS"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [ -n "$PR" ]; then
	command -v gh >/dev/null || die "gh is required for --pr"
	git fetch -q --no-tags origin "+refs/heads/main:refs/remotes/origin/main" "+refs/pull/$PR/head:refs/remotes/origin/pr/$PR" || die "fetch failed"
	SHA="$(git rev-parse "origin/pr/$PR")"
	git worktree add -q --detach "$WT" "$SHA" || die "could not create the worktree"
	git -C "$WT" -c user.name=local-ci -c user.email=local-ci@example.com merge -q --no-edit origin/main >/dev/null 2>&1 ||
		die "PR #$PR does not merge cleanly with origin/main: merge main into it first"
	WHAT="PR #$PR at ${SHA:0:7} merged with main at $(git rev-parse --short origin/main)"
else
	SHA="$(git rev-parse --verify -q "${REF:-HEAD}^{commit}")" || die "no such commit: ${REF:-HEAD}"
	git worktree add -q --detach "$WT" "$SHA" || die "could not create the worktree"
	WHAT="${REF:-HEAD} at ${SHA:0:7}"
	if [ -z "$REF" ] && [ -n "$(git status --porcelain)" ]; then
		echo "local-ci: note: your checkout has uncommitted changes; they are not part of this run (commit them first)"
	fi
fi
TREE="$(git -C "$WT" rev-parse 'HEAD^{tree}')"
echo "local-ci: verifying $WHAT (tree ${TREE:0:7}) in $WT"

# --- the steps -------------------------------------------------------------------------------------------------
# Every step runs without your tokens or Fleet's secrets, and never against the owner's live Fleet.
# Every FLEET_* and FAKE_CLAUDE_* variable goes too (the e2e harness copies the environment into the hub and nodes it
# starts: FLEET_HUB_HOST=0.0.0.0 from your shell would bind a test hub, open with no password, on every interface).
SCRUB=(GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CONFIG_DIR GEMINI_API_KEY
	NPM_TOKEN NODE_AUTH_TOKEN CI_LOCAL_TEST_LIMIT)
ROWS=()
FAILED=0
N=0
step() { # step <seconds> <name> <command...>
	local limit="$1" name="$2"; shift 2
	# tools/hooks/hooks.test.mjs only: a shorter limit (a positive integer below the step's own; never a longer one).
	case "${CI_LOCAL_TEST_LIMIT:-}" in '' | *[!0-9]* | 0*) ;; *) [ "$CI_LOCAL_TEST_LIMIT" -lt "$limit" ] && limit="$CI_LOCAL_TEST_LIMIT" ;; esac
	N=$((N + 1))
	local log="$LOGS/$(printf '%02d' "$N")-$(echo "$name" | tr -c 'a-z0-9\n' '-').log"
	local start; start="$(date +%s)"
	printf '  %-34s ' "$name"
	(
		cd "$WT" || exit 1
		for v in "${SCRUB[@]}"; do unset "$v"; done
		for v in $(compgen -e | grep -E '^(FLEET|FAKE_CLAUDE)_'); do unset "$v"; done
		export CI=true
		exec perl -e 'setpgrp(0, 0); exec @ARGV or die "cannot run $ARGV[0]: $!\n"' "$@"
	) >"$log" 2>&1 </dev/null &
	local pid=$!
	CUR_PGID="$pid"
	local marker="$LOGS/$N.timed-out"
	# The watchdog marks the step before it signals it, so a step that exits 0 on that TERM is still a failure.
	# The watchdog has its own process group, so whatever kills this run (alone, with its group, or during its cleanup)
	# leaves it alive to notice: then it ends the step's group itself at once, TERM then KILL (a group that still has
	# members cannot have had its id reused).
	perl -e 'setpgrp(0, 0); my ($t, $g, $m, $run) = @ARGV;
		sub end { kill "TERM", -$g if kill 0, -$g; for (1 .. 5) { last unless kill 0, -$g; sleep 1 } kill "KILL", -$g if kill 0, -$g }
		for (1 .. $t) { sleep 1; if (getppid() != $run) { end(); exit 0 } }
		open(my $f, ">", $m); close $f; end(); sleep 1 while getppid() == $run' "$limit" "$pid" "$marker" "$$" &
	local dog=$!
	CUR_DOG="$dog"
	wait "$pid"
	local code=$? timed=0
	# The watchdog marks a step before it signals it, so the marker read here, before the cleanup below, means the
	# limit stopped the step; a step that ended in time is never failed by a limit passing during that cleanup.
	[ -e "$marker" ] && timed=1
	stop_current # whatever the step left in its group: TERM, then KILL, with the watchdog alive until it is done
	wait "$dog" 2>/dev/null
	local secs=$(($(date +%s) - start)) result=pass
	if [ "$timed" = 1 ]; then
		result="fail (time limit ${limit}s)"
		FAILED=$((FAILED + 1))
	elif [ "$code" -ne 0 ]; then
		result=fail
		FAILED=$((FAILED + 1))
	fi
	ROWS+=("$name	$result	$secs")
	printf '%s (%ss)\n' "$result" "$secs"
	if [ "$result" != pass ]; then tail -n 25 "$log" | sed 's/^/      | /'; fi
}
skip() { N=$((N + 1)); ROWS+=("$1	skipped: $2	0"); printf '  %-34s skipped: %s\n' "$1" "$2"; }

step 600 "install (npm ci)" npm ci --prefer-offline --no-audit --no-fund
step 120 "gates: self-tests" node tools/gates/run-gates.mjs --selftest
step 300 "gates" node tools/gates/run-gates.mjs
step 600 "typecheck" npm run typecheck
step 900 "unit tests" npm test
step 300 "tools tests" npm run test:tools
step 300 "web build" npm run build:web
if [ "$E2E" = 1 ]; then
	step 1800 "e2e (Playwright, fake-claude)" npm --workspace @fleet/e2e test
else
	skip "e2e (Playwright, fake-claude)" "--no-e2e"
fi

# --- the verdict -----------------------------------------------------------------------------------------------
VERDICT=pass
[ "$E2E" = 0 ] && VERDICT=partial
[ "$FAILED" -gt 0 ] && VERDICT=fail
MAIN_SHA="$(git rev-parse -q --verify origin/main 2>/dev/null || echo unknown)"
printf '%s\n' "${ROWS[@]}" | node -e '
	const [tree, commit, main, verdict, what, file] = process.argv.slice(1);
	const steps = require("fs").readFileSync(0, "utf8").trim().split("\n").map((l) => { const [name, result, seconds] = l.split("\t"); return { name, result, seconds: Number(seconds) }; });
	const rec = { tree, commit, main, verdict, what, at: new Date().toISOString(), node: process.version, platform: `${process.platform} ${process.arch}`, steps };
	require("fs").writeFileSync(file, JSON.stringify(rec, null, 1) + "\n");
' "$TREE" "$SHA" "$MAIN_SHA" "$VERDICT" "$WHAT" "$RECORDS/$TREE.json"
echo "local-ci: $VERDICT for $WHAT (tree ${TREE:0:7}); recorded in ${RECORDS/#$HOME/~}/${TREE}.json"

if [ "$POST" = 1 ]; then post "$SHA" "$VERDICT"; fi
[ "$VERDICT" = pass ]
