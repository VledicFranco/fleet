# Fleet on the local Kubernetes cluster

How Fleet is deployed on the owner's computer and how an agent gets an environment of its own to try a change in.
Decided in [ADR-014](../decisions/ADR-014-fleet-on-a-local-kubernetes-cluster.md). Everything goes through
`npm run k8s -- <command>` (`tools/k8s/cli.mjs`); run it with no command for the list.

**Never run bare `kubectl` or `helm`.** The computer's default context can be a company's production cluster. The tool
has its own kubeconfig (`~/.kube/fleet.yaml`) and names it on every call; for anything it has no command for, use
`npm run k8s -- kubectl …` or `npm run k8s -- helm …`, which cannot be pointed elsewhere.

## The loop: try a change (seconds, no permission needed)
```bash
npm run k8s -- env up --seed     # this worktree, uncommitted edits included, at http://127.0.0.1:75xx
# edit, then the same command again (without --seed): the change is there, sessions and data kept
npm run ci:quick                 # gates, types, unit and tools tests on this worktree, edits included (about a minute)
npm run k8s -- env down          # or leave it: it removes itself after 8 h (--ttl 2d for longer)
```
| You want | Command |
|---|---|
| A name of your own (default: the branch) | `env up <name>` |
| A logged-in fake account and an idle worker | `--seed` |
| MongoDB and Postgres too | `--stores` |
| What it runs, its logs, a shell | `env status`, `env logs [--node]`, `env sh [--node]`; one command: `env sh -- <command>` |
| Every environment and its address | `env ls` |

- **It runs your files.** The worktree becomes a commit on no branch (your checkout and index are not touched; ignored
  files such as `.env` are never in it), goes into the pods as a git bundle, and is **released through fleet-keeper's
  canary**, the path production uses. A change that cannot start or loses its node fails here, and the last good one
  keeps serving.
- **Claude is fake-claude**, from the same release: no login, no tokens. Never log a real account in there.
- **Measured** on the owner's computer (2026-12-18): a new environment about 25 s, an edit about 9 s. A change to the
  keeper, the protocol, the lockfile or `deploy/docker` needs a new image first, which `env up` builds by itself (minutes).
- **After a reboot** an environment starts from its image's code, empty: run `env up` again.
- Keep the ones you are not using down: each holds about 300 MB of memory.

## Production (the owner's: ask first, CLAUDE.md «Irreversible»)
The namespace `fleet-prod`: hub, one node (`docker`), MongoDB and Postgres. Its page is `127.0.0.1:7300`, which
`tailscale serve` publishes to the tailnet ([`hosting.md`](../hosting.md) §1).

| What changed | Command | What happens |
|---|---|---|
| Fleet's code | `prod release` (or «Release» on the page) | The keeper canaries `origin/main`: the hub, then each node between turns; rolled back if it fails. No pod restarts, nothing disconnects ([ADR-006](../decisions/ADR-006-canary-releases-through-fleet-keeper.md)) |
| The keeper, Node, Claude Code, the browser, the chart | `prod deploy`, from a commit on `origin/main` | The same image and chart run first in a throwaway environment; then helm replaces the pods (about 10 s without the page; sessions resume) and goes back to the version before if they are not ready in 3 min |
| Nothing: look | `prod status`, `prod logs [--node]` | Read only, no grant needed |

By hand, the last resort: `npm run k8s -- helm rollback fleet -n fleet-prod`.

**The data** is in the Docker volume `fleet-k8s-data` (`prod/hub`, `prod/node`, `prod/mongo`, `prod/postgres`), not in the
cluster: deleting and creating the cluster again keeps it. Deleting that volume deletes the vault, the accounts' logins
and the databases. A pod whose folder is missing does not start, rather than start empty.

## Setup
Once per computer: Docker, `kubectl`, `helm` and `k3d` (5.9 or newer) installed, then:
```bash
npm run k8s -- cluster up                          # k3s in Docker, a registry, 32 ports for environments (about 25 s)
npm run k8s -- prod secrets deploy/docker/.env     # production only: its tokens and passwords, read by kubectl
npm run k8s -- prod data empty                     # production only: its folders; `compose` copies a Compose deployment's
npm run k8s -- prod deploy
```
The cluster and the registry start with Docker. To make the cluster again: `k3d cluster delete fleet`, then `cluster up`,
`prod secrets` and `prod deploy`. Another computer that only runs a node uses Docker Compose
([`deploy/docker/README.md`](../../deploy/docker/README.md)).

## What keeps it safe
- **A test environment is walled off** (`deploy/helm/fleet/templates/policy.yaml`): it reaches itself, DNS and the
  public internet; not production, this computer, its LAN, its tailnet, another environment or the cluster's API. It
  mounts nothing of this computer, holds no real secret, and has a memory quota and an expiry.
- **Production accepts no pod of another namespace,** and its databases only the hub.
- **Every address is on `127.0.0.1`.** Never publish an environment through Tailscale: its page has no password.
- Fleet's containers run as uid 1000 with no way to gain a privilege; the node keeps `SYS_CHROOT` for Chrome's sandbox
  (`deploy/docker/README.md`, «Security»). `tools/k8s/chart.test.mjs` checks these on the rendered chart.

## When something is off
| You see | Why | Do |
|---|---|---|
| `there is no Fleet cluster on this computer yet` | Never set up here | `cluster up` |
| `connection refused` on 6560 | Docker, or the cluster's container, is stopped | Start Docker, then `cluster up` |
| `release.failed` or `release.rolled-back` from `env up` | The canary refused your change | `env logs` (the hub), `env logs --node` |
| A pod stays `ContainerCreating`, `hostPath type check failed` | Production's data folder is missing | Look at the volume before anything else; `prod data` only fills an empty one |

**Wrong if:** `env up` in a worktree with an uncommitted edit shows a page without that edit; or `curl` from a test
environment's pod gets an answer from production; or `npm run k8s -- kubectl --context <another> get ns` runs.
