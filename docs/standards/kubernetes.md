# Fleet on the local Kubernetes cluster

How Fleet is deployed on the owner's computer and how an agent gets an environment of its own to try a change in.
Decided in [ADR-015](../decisions/ADR-015-fleet-on-a-local-kubernetes-cluster.md). Everything goes through
`npm run k8s -- <command>` (`tools/k8s/cli.mjs`); run it with no command for the list.

**Never run bare `kubectl` or `helm`.** The computer's default context can be a company's production cluster. The tool
has its own kubeconfig (`~/.kube/fleet.yaml`) and names it on every call; for anything it has no command for, use
`npm run k8s -- kubectl …` or `npm run k8s -- helm …`, which refuse every flag that names another cluster.

## The loop: try a change (seconds, no permission needed)
```bash
npm run k8s -- env up --seed     # this worktree, uncommitted edits included, at http://127.0.0.1:75xx
# edit, then the same command again: the change is there, sessions and data kept (a new image empties it: below)
npm run ci:quick                 # gates, types, unit and tools tests on this worktree, edits included (about a minute)
npm run k8s -- env down          # or leave it: the cluster removes it after 8 h (--ttl 2d for longer)
```
| You want | Command |
|---|---|
| A name of your own (default: the branch) | `env up <name>`; one that another worktree already uses is refused |
| A logged-in fake account, an idle worker, and the connections each stand-in begins with | `--seed` |
| MongoDB and Postgres too | `--stores` |
| What it runs, its logs, a shell | `env status`, `env logs [--node]`, `env sh [--node]`; one command: `env sh -- <command>` |
| Every environment and its address | `env ls` |

- **It runs your files.** The worktree becomes a commit on no branch (your checkout and index are not touched; ignored
  files such as `.env` are never in it), goes into the pods as a git bundle, and is **released through fleet-keeper's
  canary**, the path production uses. A change that cannot start or loses its node fails here, and the last good one
  keeps serving.
- **Claude is fake-claude**, from the same release: no login, no tokens. Never log a real account in there.
- **The plugins' services are stand-ins** (`packages/fake-providers`), from the same release: `env up` starts them in the hub's
  pod on `127.0.0.1:7390`, and `FLEET_PLUGIN_UPSTREAM` (`deploy/helm/fleet/values-env.yaml`) sends every plugin there. No real
  calendar, chat or GitHub is read, so never enter a real key: the stand-in would get it.
- **Measured** on the owner's computer (2026-12-18): a new environment about 25 s, an edit about 9 s. A change to the
  keeper, the protocol, a `package.json`, the lockfile or `deploy/docker` needs a new image first, which `env up` builds by itself (minutes).
  New pods are empty ones, and it says so: add `--seed` again.
- **After a reboot** an environment starts from its image's code, empty: run `env up` again.
- Keep the ones you are not using down: each holds about 300 MB of memory.

## Production (the owner's: ask first, CLAUDE.md «Irreversible»)
The namespace `fleet-prod`: hub, one node (`docker`), MongoDB and Postgres. Its page is `127.0.0.1:7300`, which
`tailscale serve` publishes to the tailnet ([`hosting.md`](../hosting.md) §1).

| What changed | Command | What happens |
|---|---|---|
| Fleet's code | `prod release` (or «Release» on the page) | The keeper canaries `origin/main`: the hub, then each node between turns; rolled back if it fails. No pod restarts, nothing disconnects ([ADR-006](../decisions/ADR-006-canary-releases-through-fleet-keeper.md)) |
| The keeper, Node, Claude Code, the browser, the chart | `prod deploy`, from a commit on `origin/main` | An image is built from that commit. It and the chart run first in a throwaway environment; then helm replaces the pods (about 10 s without the page; sessions resume) and goes back to the version before if they are not ready in 3 min |
| Nothing: look | `prod status`, `prod logs [--node]` | Read only, no grant needed |

By hand, the last resort: `npm run k8s -- helm rollback fleet -n fleet-prod`.

**Your limits** (Lysica's starts and paid Gemini calls (pictures, looks, questions); how many sessions run and what memory they take) are plain numbers in
`deploy/helm/fleet/values-prod.yaml`, the first ones with their reasons: edit, bring it to `main`, `prod deploy`. In the file `prod secrets` loads they do nothing, and it says so.
Her workers at once have no limit there until A-24; the file says why. The cap per account (`FLEET_MAX_SESSIONS_PER_ACCOUNT`) is the other way round: it stays in that file.
`tools/k8s/chart.test.mjs` fails when Compose hands a container a setting that production's chart does not, unless its list says why.

**Your domains** ([`docs/spec.md`](../spec.md) «Domains») go beside the hub's other data, and it reads them when it starts (about
10 s without the page; sessions go on). Before the first file, `prod deploy` once (a release does not bring the keeper): a
keeper from before domains takes a hub that refuses the file for a broken release and starts the one before it, which knows
no domains and stays once the file is right.
```bash
# MSYS_NO_PATHCONV: without it, Git Bash on Windows turns /data into a folder of its own
MSYS_NO_PATHCONV=1 npm run k8s -- kubectl -n fleet-prod exec -i deploy/hub -- tee /data/hub/domains.json < domains.json
npm run k8s -- kubectl -n fleet-prod rollout restart deploy/hub
npm run k8s -- prod logs        # a mistake in the file is here, with its line: the hub starts once the file is right
```
After 3 minutes of a refused file Kubernetes ends the container, then waits up to 5 minutes to start it again, and `exec`
finds none: `rollout restart` once more, and copy the corrected file within 3 minutes.

**Your schedules and weather** ([`docs/spec.md`](../spec.md) «Time and weather») go in the same way as `/data/hub/time-place.json`, and need no
restart: a mistake in the file is in the log, with its line, and stops only them.

Leave `FLEET_DOMAINS` out of the file `prod secrets` loads: it only names another path inside the container, and one that is
not there stops the hub.

**The data** is in four Docker volumes outside the cluster, with the names Docker Compose gives them
(`fleet-master_fleet-hub-data`, `fleet-master_fleet-mongo-data`, `fleet-master_fleet-pg-data`,
`fleet-node_fleet-node-data`): deleting the cluster keeps them, deleting them deletes the vault, the accounts' logins and
the databases. ⛔ Never `docker compose up` the `fleet-master` or `fleet-node` project while the cluster runs production:
two databases on the same files destroy them (`cluster up` and `prod deploy` refuse the other way round; Compose has no such check).

## Setup
Once per computer: Docker, `kubectl`, `helm` and `k3d` (5.9 or newer) installed, then:
```bash
npm run k8s -- cluster up                          # k3s in Docker, a registry, 32 ports for environments (about 25 s)
npm run k8s -- prod secrets deploy/docker/.env     # production only: its tokens and passwords, read by kubectl
npm run k8s -- prod deploy                         # production only
```
`prod secrets` refuses what would break production, and names the settings of that file the chart ignores (`FLEET_WORK` is
`cluster up --work`; the rest is `values-prod.yaml`). `FLEET_HUB_PUBLIC_URL` is the hub's address as the node Lysica runs on
reaches it; without one, the address inside the cluster.
`cluster up` mounts production's volumes, and says so when it had to make one, empty. The cluster and the registry start
with Docker. To make the cluster again: `k3d cluster delete fleet`, then the same three commands. Another computer that only
runs a node uses Docker Compose ([`deploy/docker/README.md`](../../deploy/docker/README.md)).

### Moving from Docker Compose, and back
The same volumes serve both, so nothing is copied; only one of the two may run at a time.
1. `docker compose -p fleet-node down`, then `docker compose -p fleet-master down`. ⛔ Never with `-v`, which deletes the data.
2. The commands under «Setup» (`cluster up --work <folder>` for the folder the node's sessions see as `/work`).
3. Back: `npm run k8s -- helm uninstall fleet -n fleet-prod --wait`, `k3d cluster delete fleet` (it holds port 7300), then
   Compose's `up -d` ([README](../../deploy/docker/README.md)).

## What keeps it safe
- **A test environment is walled off** (`deploy/helm/fleet/templates/policy.yaml`): it reaches itself, DNS and the
  public internet; not production, this computer, its LAN, its tailnet, another environment or the cluster's API. It
  mounts nothing of this computer, holds no real secret, has a memory quota, and is removed by a job in the cluster when
  its time is up (`tools/k8s/cleanup.yaml`; the cluster refuses that job any other namespace).
- **Production accepts no pod of another namespace,** and its databases only the hub. Its image is built from a commit on
  `origin/main` and deployed by digest: an environment's image holds an agent's unreviewed files and is never used.
- **Every address is on `127.0.0.1`.** Never publish an environment through Tailscale: its page has no password.
- Fleet's containers run as uid 1000 with no way to gain a privilege; the node keeps `SYS_CHROOT` for Chrome's sandbox
  (`deploy/docker/README.md`, «Security»). `tools/k8s/chart.test.mjs` checks these on the rendered chart.

## When something is off
| You see | Why | Do |
|---|---|---|
| `there is no Fleet cluster on this computer yet` | Never set up here | `cluster up` |
| `connection refused` on 6560 | Docker, or the cluster's container, is stopped | Start Docker, then `cluster up` |
| `release.failed` or `release.rolled-back` from `env up` | The canary refused your change | `env logs` (the hub), `env logs --node` |
| `the cluster exists and is another one` | It was made with other volumes or another port, e.g. to rehearse | What it says; the volumes stay |
| `the cluster's data is in use by …` | Docker Compose runs production now | Leave it, or move («Moving from Docker Compose») |
| `an earlier deploy was cut short` | helm was killed halfway, or runs in another terminal | The command it prints; the data stays |
| A pod stays `ContainerCreating`, `hostPath type check failed` | The cluster was made without production's volumes | `docker inspect k3d-fleet-server-0` shows what is mounted; make the cluster again |

**Wrong if:** `env up` in a worktree with an uncommitted edit shows a page without that edit; or `curl` from a test
environment's pod gets an answer from production; or `npm run k8s -- kubectl --context <another> get ns` runs.
