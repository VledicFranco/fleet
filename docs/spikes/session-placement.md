# Spike: where a session should run (S-18, #317)

Evidence, not a spec. Measured on 2026-12-20 on the development computer: Windows 11, 64 GB, Docker 29.5.3 in WSL 2
(32 CPUs, 31 GiB, 8 GB swap, kernel 6.6, cgroup v2). Other builds ran at the same time, so times are rough and memory is not.
Every container was a throwaway of this spike. The live Fleet was not read or touched, and no Claude session was started.

## Answer
**No, sessions are not in pods:** each is a process that the node daemon starts, and on the node that runs in the cluster,
the daemon and all its sessions share **one** container with **one** 8 GiB limit (a node outside Docker has none). **Keep them processes on
every system** and let the node measure and limit them (O-12): a container or a pod per session uses the same kernel limit,
starts slower, and needs a new credential and a new way to reach the hooks and the screen. The weak point today is the shared
limit: as Kubernetes describes it, reaching it ends the node, its keeper and every session together.

**What this leaves open:** a process can read every file its user can, so nothing here keeps one domain's session out of another's
folders. A-15 (#271) must bring that wall, and its acceptance does not ask for it yet.

## How it is today (read in the code)
| Question | Answer | Where |
|---|---|---|
| What starts a session | the node daemon, with `pty.spawn` of the official `claude` | `packages/terminal/src/pty.ts:40`, `packages/node/src/session/managed-session.ts:147` |
| What runs in the node's pod | one container: tini, the keeper, the daemon, every session and all they start | `deploy/helm/fleet/templates/node.yaml:33`, `deploy/docker/entrypoint.sh:65` |
| What limits the number | a count, not memory: `FLEET_MAX_SESSIONS` (8) | `packages/node/src/daemon/daemon.ts:320`, `deploy/helm/fleet/values-prod.yaml:14` |
| What limits the memory | in the cluster, 8 GiB for the whole container. In Compose, nothing. On a node outside Docker, nothing | `deploy/helm/fleet/values.yaml:37`, `deploy/docker/compose.node.yml` (no limit in it) |
| After a node restart | every session that was running is resumed at once with `--resume`; a turn under way is lost | `packages/node/src/daemon/daemon.ts:137` |
| Who can see the use | nobody, short of asking the container by hand: Fleet reports none, and `kubectl top` has no data without metrics-server | `tools/k8s/cluster.mjs:95` |

## Do the requests and limits fit?
`deploy/helm/fleet/values.yaml:24-37`, `deploy/helm/fleet/templates/stores.yaml:48` and `:75`. "Needed" is memory the
kernel cannot drop; page cache is extra and given back under pressure. Copies of the same images, empty, 90 s after starting.

| Pod | Request / limit | Needed when idle | Needed at its peak | Fits? |
|---|---|---|---|---|
| hub | 256 Mi / 2 Gi | 159 MB | 277 MB in a release; at least 684 MB when the release installs its dependencies | Yes. The embedder adds about 0.6 GB (`local-embedder.md`), still under 2 GiB |
| node | 256 Mi / 8 Gi | 110 MB, no session | 225 MB in a release, plus the sessions | **Unknown until S-4** |
| mongo | 256 Mi / 2 Gi | 129 MB (and 321 MB of cache) | not measured | Yes, for what uses it today: nothing (below) |
| postgres | 128 Mi / 2 Gi | 25 MB (and about 90 MB of cache) | not measured | Same |

- A release that ran `npm ci` filled the hub's 2 GiB with page cache and met the limit 7,933 times (`memory.events`:
  `max 7933, oom 0, oom_kill 0`): no harm, and no reason to raise it. With dependencies cloned it built in 2.7 s.
- **The node's 8 GiB is a guess for 8 sessions.** Claude Code's documentation asks for a computer with
  [4 GB of RAM or more](https://code.claude.com/docs/en/setup) and shows a warning when one session's heap passes
  [2.5 GB](https://code.claude.com/docs/en/troubleshooting). Four sessions at that warning pass 8 GiB, before any build,
  test or browser they start.
- The limits add up to 14 GiB on a virtual machine of 31. They reserve nothing: raising one costs nothing until it is used.
- CPU: requests of 50m to 100m and no CPU limit. Right as it is: a CPU limit would slow builds and save nothing. Each pod used
  0.9 to 4.1 s of CPU in its first 90 s, its start included; repeated on a much busier computer, the node 6 s and the hub 8 to 13 s.

## What a limit does (measured)
One container, a Python process that fills memory 10 MB at a time, limits written to cgroup v2 files.

| Case | Without swap (what a pod gets) | With swap (what `docker run -m` gives) |
|---|---|---|
| `memory.max` 200 MB, wants 400 | killed (exit -9) at 180 MB, 0.16 s | finishes; the rest goes to swap |
| `memory.high` 200 MB, wants 400 | **frozen**: stuck at 209 MB for the 30 s watched; finished 0.37 s after the limit was raised | finishes |
| `memory.max` raised from 200 to 400 while it ran | finishes | finishes |
| `memory.max` lowered to 150 while it used 314 | accepted, killed in 0.21 s | accepted after 5.4 s, survives |
| `memory.high` lowered to 150 while it used 314 | no change (it asked for no more) | pushed to swap, survives |
| One limit for two processes, `memory.oom.group=1` | **both killed, the quiet one too** | no kill |
| The same, `memory.oom.group=0` | only the one that grew is killed | no kill |
| A limit per session inside the shared one | the session is killed, the daemon lives | no kill |

- **The limit can change while it runs.** `docker update` did it on a running container in 0.22 s, up and down. Lowered
  under what it used, the container was killed (exit 137, `OOMKilled`).
- **Kubernetes sets `memory.oom.group` on every container** under cgroup v2, unless the kubelet's `singleProcessOOMKill` is true
  ([blog, 2026-10-06](https://kubernetes.io/blog/2026/10/06/kubernetes-cgroups-v2-shift/)), and pods
  [get no swap by default](https://kubernetes.io/docs/concepts/cluster-administration/swap-memory-management/). So the node's pod should be
  the «both killed» case, and its restart then resumes every session at once, under the load that killed it. Not read on the live pod.
- **`memory.high` is not a gentle limit in the cluster.** Without swap a session would look hung. Use it only to warn.

## The three placements
| | A process of the node | A container per session | A pod per session |
|---|---|---|---|
| Limit changes while it runs | yes: cgroup, Job Object; not on macOS | yes, `docker update` (measured) | yes: [stable in 1.35](https://kubernetes.io/blog/2025/12/19/kubernetes-v1-35-in-place-pod-resize-ga/), beta in 1.33, alpha in 1.27; the cluster runs k3s 1.35.5. Lowering waits while the pod uses more, as a best effort; a pod with swap cannot be resized |
| Added start time | 0.4 ms for a limited cgroup; 17 to 21 ms to start and assign on Windows | 0.65 s (0.88 s with a network), 0.25 s of it the docker command; 2 to 3 s on a much busier computer | not measured; a container start plus the scheduler |
| The login (P-3) | the account's own folder, as now | the same folder **mounted**, never copied | the same folder mounted |
| Claude in a PTY (P-4) | yes | yes, through Docker's terminal stream | yes, through the Kubernetes API's stream |
| New power the node needs | none | Docker's socket: control of the whole engine | a Kubernetes credential. None is mounted today (`_helpers.tpl:45`), and a session runs as the node's user, so it could read it |
| Hooks and statusline | `127.0.0.1` (`packages/node/src/hooks/receiver.ts:33`) | need a network path and the release's relay scripts mounted | the same |
| Folder and git | as now | the folder mounted at **the same path**: the transcript's place comes from it (`packages/claude/src/transcript.ts:12`), and a git worktree stores absolute paths | the same |
| After a node restart | stopped, then resumed | could live on, with new code to attach again | the same |
| Cleanup of what it started | by process tree; nothing on Windows (`packages/terminal/src/proctree.ts:11`) | complete | complete |
| Tools it sees | the computer's | the image's, always Linux | the image's, always Linux |

A container's real advantage is a **wall**, not a limit: a session that sees only its domain's folders and secrets. That is A-15
(#271), and it is the reason to open this question again.

## On each system
**Linux, outside a container.** The best case. A systemd user unit for the node (N-8) with `Delegate=yes` gives it a group
of its own, and it can make one group per session. For one program, `systemd-run --user --scope -p MemoryMax=…` does it, and
`systemctl --user set-property` changes it while it runs. Read in systemd's manual ([limits](https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html),
[set-property](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html)); not run here (no systemd).

**Linux, in today's pod or Compose container.** Not possible as it is: `/sys/fs/cgroup` is read-only there (`mkdir: Read-only
file system`). It worked in a test container with `--security-opt writable-cgroups=true`, started as root only to hand its group to
uid 1000 and then drop: uid 1000 made a limited group, the session in it was killed (exit 137), the daemon lived, the limit was
raised while it ran, and uid 1000 could not raise the container's own limit. In the cluster that needs containerd's
[`cgroup_writable`](https://github.com/containerd/containerd/blob/main/docs/cri/config.md) (since [2.1](https://kubernetes.io/blog/2026/09/04/kubernetes-v1-37-rootless-beta/); [k3s 1.35.5](https://github.com/k3s-io/k3s/releases/tag/v1.35.5%2Bk3s1) ships 2.2.3) or the pod field that is
[alpha in 1.38](https://www.kubernetes.dev/resources/keps/5474/), and a root start that `runAsNonRoot` forbids (`node.yaml:29`). Not worth it before S-4.

**Windows.** A Job Object limits the memory a process tree *commits* (not its RAM). Measured with Node.js as the program:
- at 400 MB it ended: exit 134, `JavaScript heap out of memory`, peak 400 to 410 MB;
- raised from 400 to 2,000 MB while it ran, it finished; lowered from 2,000 to 400, it ended on reaching 400;
- **closing the job ended the whole tree, a detached child included.** That is the cleanup `docs/hosting.md:8` says Windows lacks.

Node.js has no call for it: it needs a small native helper. A container here is a Linux machine, without the owner's Windows tools.

**macOS.** Nothing limits a process tree. Asked for exactly that, an Apple engineer answered
["No"](https://developer.apple.com/forums/thread/856087) (November 2026). `taskpolicy -m` starts one program with a memory limit, and
its [manual](https://keith.github.io/xcode-man-pages/taskpolicy.8.html) has no form that changes it later. Containers there are Linux virtual
machines, and the login is [in the Keychain](https://code.claude.com/docs/en/authentication), which they cannot read: the owner would log
in again inside. So on a Mac the node itself must watch and act. Not tested: no Mac here.

## Recommendation: processes, limited by the node
**Wrong if:** S-4 shows that one session can take the computer down faster than the node can act (it looks every 30 s today,
`packages/node/src/daemon/reaper.ts:52`); or A-15 decides that domains need walls the process cannot give.

### What O-12 (#318) should do
1. **Count the tree, not `claude` alone, and do not add up RSS.** `claude --version` shows 33 MB of RSS but charged 4 MB to its own
   group: the rest is its 300 MB program file, already in the cache and shared by every session. Linux: `Pss` in `/proc/<pid>/smaps_rollup`. Windows: private bytes.
   **Wrong if:** in S-4 the sum of `Pss_Anon` over all processes differs from the container's `anon` by more than 10 %.
2. **Windows needs its own process table.** `processTable()` is empty there. Asking Windows (CIM) took 0.74 s for 670 processes,
   1.5 s with PowerShell's start: keep the 30 s rhythm, do not poll faster.
   **Wrong if:** a cheaper source (a Job Object's own counters) is built first.
3. **Take the ceiling from the container when there is one.** `memory.max` can be read though the folder is read-only. Keep some back
   for the daemon and a release: 225 MB measured with dependencies cloned, more when it installs them, so 1 GB is my guess. Outside a container, use the owner's setting.
   **Wrong if:** a release on a full node ends in an `oom_kill`.
4. **Refuse by memory in three places:** a start (`daemon.ts:320`), a revive (`launch.ts`, `reviveRefusal`) and **the resume after a
   restart** (`daemon.ts:137`), which today brings everything back at once. The third is not in the issue's acceptance.
   **Wrong if:** after a memory kill of the node's container, it comes back and is killed again.
5. **Say when memory was the cause.** A killed session is only `exited` with code 137 today. `oom_kill` in `memory.events` tells them apart.
   **Wrong if:** the page shows a plain exit for a session the kernel killed.
6. **Do not build cgroups per session now.** The Windows Job Object is the one worth its native helper, for the cleanup first and the limit second, once the owner decides to support Windows (`docs/hosting.md`, an ADR).
   **Wrong if:** S-4 finds single sessions that grow past 2 GB in under 30 s.

### What O-13 (#319) should do
1. **Park by ending the process, and bring it back with what exists:** `session.revive` (`daemon.ts:364`) resumes the conversation.
   Freezing a session (`cgroup.freeze`) stops its CPU but should keep its memory (not measured). **Wrong if:** S-4 shows a resume costs more tokens than an idle session is worth.
2. **Reuse `restartBlocker`** (`packages/node/src/session/signals.ts:134`): it already says when a session may be stopped without losing
   anything (no turn, no typing, no permission asked). It does not see a job an idle session left running (a dev server, a test run),
   which a park would end: add that. **Wrong if:** a session is parked in the middle of a turn, or with such a job.
3. **Take the signal from the node on the owner's own system.** A node in Docker sees the virtual machine's memory, not the
   computer's. Here that machine is half of the computer, WSL's [default](https://learn.microsoft.com/en-us/windows/wsl/wsl-config), so
   the two nodes must be judged together by the hub. **Wrong if:** the Docker node can report the computer's free memory by itself.
4. **Mark a parked session as parked.** Lysica's keeper (ADR-008) revives her whenever her own session has exited, unless the owner put her to sleep, and would undo her parking.
   **Wrong if:** a parked session starts again before the node says the computer is free.

## Savings today, with no new design
Anything on production is the owner's to grant, the first row (it only reads) included. In order of value:

| Do | Expected effect | How to check | Wrong if |
|---|---|---|---|
| **Read the node's real peak first.** `npm run k8s -- kubectl -n fleet-prod exec deploy/node -- sh -c 'cat /sys/fs/cgroup/memory.peak /sys/fs/cgroup/memory.events /sys/fs/cgroup/memory.oom.group'` (a person allows it first: `docs/standards/kubernetes.md`, «By hand») | No saving; it replaces the 8 GiB guess. A peak near 8 GiB: raise the limit (Kubernetes 1.35 can do it without a restart; not tried here). `oom_kill` above 0: it already happened | the command itself | the container restarted recently (the peak starts again) |
| **`singleProcessOOMKill: true`** in a [kubelet drop-in](https://docs.k3s.io/installation/configuration), placed by `cluster up` as it places the seccomp profile | One process dies at the limit, not the node and every session; no mass resume. Saves lost turns, not memory. It needs a cluster restart, and it changes every pod of the cluster, the databases too. Kubernetes keeps it for those who need the behaviour it had before | `memory.oom.group` reads 0 in the node's pod | the kernel picks the daemon: it ends the biggest process, and the daemon is about 95 MB |
| **Turn the databases off** (`stores.enabled: false`) until something uses them | About 150 MB needed and 410 MB of cache less, and 4 GiB less of limits. The data stays in its volumes. It takes back a part of ADR-012, so it needs a decision | two pods fewer in `prod status` | the owner uses them through the hub. The code only asks for their health (`packages/hub/src/main.ts:131`), and the network policy lets nobody but the hub in (`policy.yaml:9`) |
| **End test environments when done** (`env down`) | About 300 MB each, up to 8 h earlier (`docs/standards/kubernetes.md:34`) | `env ls` | none is running |
| **Give Compose's node a limit** (`mem_limit`) | No saving; a node on another computer can no longer take all of it | `docker inspect -f '{{.HostConfig.Memory}}' <node>` is not 0 | that computer runs only Fleet |

**Not worth doing:** a CPU limit (above); the helper each TypeScript process keeps (14 to 16 MB, four in the two pods). **The larger fixed
cost is the cluster:** k3s's documentation gives about [1.6 GB](https://docs.k3s.io/reference/resource-profiling) for a server with a workload, against
0.27 GB for an idle hub and node. ADR-015 chose it for test environments and rehearsals; this spike does not reopen that.

## What waits for S-4 (#209)
**Already known, no tokens needed:** Fleet's own copy of a session's screen costs **10 MB per session** with its 5,000 lines full (11 MB
for one, 100 for ten, 199 for twenty). The `fleet` server a supervisor runs holds 117 MB plus 55 MB, and an idle browser
server 73 MB before Chrome (private bytes, on Windows).

**Waits, and must not be guessed:**
- how many sessions fit in 8 GiB, and so `FLEET_MAX_SESSIONS`, the node's limit and any limit per session;
- how much is `claude` and how much is what it starts (tests, builds, Chrome), which decides whether a limit per session helps at all;
- how fast one can grow, which decides whether the 30 s rhythm is enough;
- what a resume costs in seconds and tokens, which decides how eagerly O-13 parks;
- whether `claude` saves its conversation when it is killed at a limit, and what it does on Windows at a Job Object's limit.

**What to run when the owner allows it** (a hub and a node of its own, never production; its volume then holds a real login):
1. Start both images on a Docker network of their own, as in this spike, the node with `-m 16g --memory-swap 16g`, `-e FLEET_MAX_SESSIONS=20`
   and a new volume at `/data`; the hub on `127.0.0.1:7399`. The owner logs one account in from that page, through `/login`.
2. At 5, 10 and 20 sessions: all idle for 5 minutes; then one fixed prompt in each (read a repository, run its tests); then 5 minutes idle.
3. Once a second, in the node's container (one `grep`: a loop over 120 processes took 2.3 s). `wchar`, all a process wrote, is the ceiling of #209's output rate:
   ```bash
   cat /sys/fs/cgroup/memory.current /sys/fs/cgroup/cpu.stat; grep -E '^(anon|file|shmem) ' /sys/fs/cgroup/memory.stat
   grep -sE '^(Name|PPid|Pss|Pss_Anon|wchar):' /proc/[0-9]*/status /proc/[0-9]*/smaps_rollup /proc/[0-9]*/io
   ```
4. Stop five and revive them: seconds until idle, and the usage before and after.
5. `docker update -m <n> --memory-swap <n>` to just above use during a turn (`-m` alone swaps instead: measured), then read the conversation after a resume.

## How it was measured
- Limits: one container `--privileged --cgroupns private`, `-m 2g`, with and without swap; groups made inside it.
- Starts: ten `docker run --rm … true` from Git Bash (median; 0.56 to 0.77 s without a network); 200 starts of `true` in and out of a group (2.07 and
  1.64 ms). `claude --version` 11 to 45 ms, `claude --help` 52 to 215 ms and 72 MB of RSS: this says nothing about a session.
- Releases: two real ones through the keeper, in this spike's own hub and node. The 277 and 225 MB were sampled every 0.2 s; the 684 MB
  every 5 s and from `anon` alone, so the true peak may be higher.
- Screen copy: `TerminalMirror` at 120 by 36 with 5,200 coloured lines, after garbage collection, on Node.js 26 for Windows.
- Repeated by a second agent the same day under heavy load: limits, `docker update`, Job Object, screen copy, idle copies. Same behaviour, needed memory within 10 %. Not the releases.

## Not checked
- The live Fleet: its use, its peak, its real `memory.oom.group`, and how often it was killed.
- A pod's start time, a pod resize, `singleProcessOOMKill` on k3s, macOS and systemd: read in documentation only. Linux outside Docker: not run.
- Idle CPU over a long stretch, and MongoDB's cache setting: that command was refused by a safety check and was not run again.
- Whether two containers can share one account's folder while both refresh the login: processes on one node already do.
- The S-4 steps above are written, not run: only the commands of steps 3 and 5 were tried, in throwaway containers.
