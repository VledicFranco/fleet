# ADR-015 · Fleet runs on a local Kubernetes cluster, and every agent gets environments of its own through the same canary

- **Status:** Accepted (2026-12-18, by the owner, «use kubernetes and helm to setup a state of the art setup for fleet, in
  a way local production (accesible through tailscale) is easily redeployeable with our canary release techniques, and so
  that agents can spin their own test environments to validate new stuff»)
- **Date:** 2026-12-18
- **Decided by:** the owner (the goal); the design by the agent that built it

## Context
- Several agents work on this repository at once. To see a change run, an agent had the e2e harness or a second Compose
  project by hand; one such copy (`fleet-val-*`) was still running, and starting with Docker, a day after its use.
- The hub is one process on SQLite files and a node is one daemon per data dir: two copies cannot share their data.
  Argo Rollouts canaries ReplicaSets and has no StatefulSet support (its issue 3502 and discussion 1346). Fleet already
  has a canary that keeps sockets and sessions: fleet-keeper (ADR-006).
- The computer's default kubectl context was a company's production cluster.
- Local CI took about 505 s, 370 s of them the browser suite one spec at a time, plus several minutes on Windows to set a
  container up each time (`docs/standards/local-ci.md`, as it was).

## Decision
1. **k3s in Docker (k3d), one cluster named `fleet`,** with its own kubeconfig file. Tools reach it only through
   `tools/k8s/kube.mjs`, which names that file and context on every call.
2. **One Helm chart, two profiles** (`deploy/helm/fleet`): `values-prod.yaml` and `values-env.yaml`.
3. **Kubernetes runs the pods; fleet-keeper releases the code.** A redeploy stays a canary release inside the pod. An
   image or chart change is rehearsed in a throwaway environment, then applied with helm and rolled back if not ready.
4. **A test environment is a namespace** made from a worktree as it is, uncommitted edits included: the files become a
   commit on no branch, sent into the pods and released by the keeper. fake-claude, no persistence, an expiry, a quota,
   and a network policy that keeps it from everything private.
5. **An environment's image is keyed by what a release cannot replace** (`deploy/docker`, the keeper, the protocol, what
   `npm ci` reads), so nearly every change needs none. Production never uses one, since it holds an agent's files: its
   image is built from a commit on `origin/main`, named by that commit and deployed by digest.
6. **Production's data stays in Docker Compose's volumes,** mounted into the cluster. The cluster can be deleted and made
   again, and moving between Compose and the cluster copies nothing: the node's volume holds the accounts' Claude logins,
   which Fleet never copies (P-3).
7. **Local CI runs its checks at once, each in a container** with the lockfile's dependencies already installed and its
   scratch space in memory, and can verify a worktree before it is committed (the verdict is the tree's, as before).
8. Docker Compose (ADR-012) stays for a computer that only runs a node. This amends ADR-012's decision 3: the owner's
   master runs on the cluster.

## Alternatives rejected
- **Argo Rollouts or Flagger for the canary:** they shift traffic between copies of a stateless app; a second hub on the
  same SQLite files is what the keeper exists to manage.
- **Argo CD or Flux:** a controller watching git, for one computer and one owner who decides each release.
- **Tilt, Skaffold or DevSpace to sync files into pods:** a second way to deliver code, which would not test the one
  production uses. The keeper's path takes about 9 s.
- **An image per change:** minutes per try, and production does not deploy that way.
- **kind, or Docker Desktop's own Kubernetes:** not tried. k3d gave a registry, fixed ports and a cluster in 22 s, and came
  back 12 s after its container was restarted; Docker Desktop's is one cluster tied to its settings, and turning it on
  restarts Docker under everything else the owner runs.
- **A virtual cluster per environment:** stronger isolation than a namespace needs to give here, where every agent is the
  owner's.

## Consequences
- Compose and the cluster must never run production at once: they share its files. `cluster up` and `prod deploy` refuse
  while a Compose container has them open; Compose cannot check the other way round, so the rule is written where its commands are.
- The release build shares files in batches and asks once whether the filesystem clones (`packages/keeper`,
  `shareTree`): 6.9 s became 1.1 s in a pod, for production's releases too.
- One more layer to understand, and `k3d` and `helm` to install. The cluster idles at a few percent of one core.
- The cluster's node is one container: if it stops, production stops, as the Docker engine already was.
- The wall around an environment is k3s's network policy, not a virtual machine: it stops mistakes and unreviewed code
  that calls out, not a kernel exploit.
- Anything on this computer, the Windows node's sessions included, still reaches production's port (ADR-013).

**Wrong if:** a change to Fleet's code needs an image or a pod restart to reach production; or an environment can reach
production; or two agents' environments share a port, data or a release.
