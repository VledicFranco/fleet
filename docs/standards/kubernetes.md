# Fleet on the local Kubernetes cluster

How Fleet is deployed on the owner's computer and how an agent gets an environment of its own to try a change in.
Decided in [ADR-015](../decisions/ADR-015-fleet-on-a-local-kubernetes-cluster.md). Everything goes through
`npm run k8s -- <command>` (`tools/k8s/cli.mjs`); run it with no command for the list.

**Never run bare `kubectl` or `helm`.** The computer's default context can be a company's production cluster. The tool
has its own kubeconfig (`~/.kube/fleet.yaml`) and names it on every call; for anything it has no command for, use
`npm run k8s -- kubectl …` or `npm run k8s -- helm …`, which refuse every flag that names another cluster, and on this one
whatever could change production until a person allows it («By hand», below). In an environment of yours, name it
(`-n fleet-env-<name>`): what stays in it is not asked about; a file (`apply -f`) is, for it can name anything.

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
| What it runs, its logs, a shell | `env status`, `env look` (as `prod look`, below), `env logs [--node]`, `env sh [--node]`; one command: `env sh -- <command>` |
| Every environment and its address | `env ls` |
| A copy of its data, or a backup's data in it | `env backup [name] --to <folder>`, `env restore [name] --from <backup>` («Back up and restore») |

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
| Nothing: look | `prod status`, `prod look`, `prod logs [--node]` | Read only, no grant needed. `prod look` is for who checks a release: below |
| Nothing: copy it | `prod backup [folder]` | Its data and secrets go to a folder of the owner's («Back up and restore») |

**Check a release** with `prod look`: each computer with its release, and since when it is online or gone; each session with its id, role, computer, state and
since when (one that ended over an hour ago is only counted); whether Lysica is awake, and why not; how long the hub's container
runs; and the hub's log of the last hour, each kind of failure once, with how often and when last. It says no secret, no word of a
conversation, no account's or session's name and no path: of a line of the log it gives the beginning, up to the first detail, and
the kind of error (`TypeError`, `ECONNREFUSED`) or how the process ended (`killed by SIGKILL`). While the hub does not answer, of its own lines it gives
only that kind, and why it does not start (its domains file, a port it cannot listen on, a fatal error). It finds failures by their words, so
a line that says one in other words is missed, and it reads the log of the container that runs now. The whole lines, with all of that in them:
`npm run k8s -- kubectl -n fleet-prod logs deploy/hub --since=1h` (`prod logs` gives the last 200 only).

**Your limits** (Lysica's starts and paid Gemini calls (pictures, looks, questions); how many sessions run and what memory they take) are plain numbers in
`deploy/helm/fleet/values-prod.yaml`, the first ones with their reasons: edit, bring it to `main`, `prod deploy`. In the file `prod secrets` loads they do nothing, and it says so.
Her workers at once have no limit there; the file says why. The cap per account (`FLEET_MAX_SESSIONS_PER_ACCOUNT`) is the other way round: it stays in that file.
`tools/k8s/chart.test.mjs` fails when Compose hands a container a setting that production's chart does not, unless its list says why.

**Your domains** ([`docs/spec.md`](../spec.md) «Domains») go beside the hub's other data, and it reads them when it starts (about
10 s without the page; sessions go on). Before the first file, `prod deploy` once (a release does not bring the keeper): a
keeper from before domains takes a hub that refuses the file for a broken release and starts the one before it, which knows
no domains and stays once the file is right. A key that came with a later release (`quietDays`, V-17) goes in once
that release has stayed: the one before it refuses such a file, so a rollback would not start.
```bash
FLEET_PROD_ALLOWED=$(npm run -s k8s -- prod allow) && export FLEET_PROD_ALLOWED     # «By hand», below: type fleet-prod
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

### By hand
`npm run k8s -- kubectl …` and `… helm …` read production unasked: `get`, `describe`, `logs`, `top`, `events`, `rollout status` and
`rollout history`; helm's `list`, `status`, `get` and `history`. **Anything else that names production (its namespace,
`values-prod.yaml`, its disk), or could reach it, is not run until a person allows it:** `exec`, `cp` and `port-forward` too, a Secret
read out, `get --raw`, a command with no namespace, with all of them or with another than a test environment's, an object of the whole
cluster (a namespace, a node), a file (`apply -f`: it can name anything), a chart or settings for helm other than this repository's with its `values-env.yaml`, and
a verb the tool does not know. The same goes for a command it cannot read for certain: one with a flag before the verb that only the verb knows (`-i get …`), or a
change with a flag the tool does not know. Put the verb first, and a flag's value after a `=`. The person does it once for a whole recipe, in a terminal, by typing `fleet-prod`:
```bash
FLEET_PROD_ALLOWED=$(npm run -s k8s -- prod allow) && export FLEET_PROD_ALLOWED
npm run k8s -- helm rollback fleet -n fleet-prod     # the last resort when a deploy went wrong
```
In PowerShell the first line is `$env:FLEET_PROD_ALLOWED = npm run -s k8s -- prod allow` (`npm.cmd` where it refuses to run `npm`). Git
Bash's own window may not count as a terminal: use Windows Terminal.
- **It holds for that shell,** and for what is started from it, so start no agent there. The variable holds a random value, of which the
  tool keeps only the hash (`~/.kube/fleet-prod-allowed/`).
- **It ends 15 minutes after the last command it let through,** counted from that command's end, so a long step cuts no recipe in two;
  from its start when you stop it with Ctrl-C (a `port-forward` of over 15 minutes ends the yes). To end it at once: `unset FLEET_PROD_ALLOWED`, or close the shell.
- **Without a terminal nobody can allow it:** a script or an agent gets a sentence that says all this. An agent asks the owner, who runs
  the command themselves.
- **It stops accidents, not intent.** Bare `kubectl` with Fleet's kubeconfig, `docker exec` or a script that makes itself a terminal pass it
  by. Why it is there: [`building-fast.md`](building-fast.md), step 5. To try a recipe of this page, change the namespace in it first, to a
  test environment of your own, and leave out its `prod allow` and `export FLEET_PROD_ALLOWED` lines: they need a person whatever the
  namespace is, and in a test environment nothing asks for a yes.
- **It reads a command by lists of flags,** those of kubectl 1.35 and 1.36 and helm 3.19 (`tools/k8s/line.mjs`). One a newer version adds is asked about in a change, unless
  its value comes after a `=`; one of these that came to take its value in another way would be misread, and only helm's are checked against the tool by a test.
- `prod release`, `deploy`, `status`, `look`, `logs`, `backup` and `secrets` do not ask: each has its own checks, and the grant they need is as before.

### Back up and restore
```bash
npm run k8s -- prod backup D:/fleet-backups      # while Fleet runs; nothing in it changes
```
**Set the folder once,** as `FLEET_BACKUP_DIR` in the environment these commands run in (on Windows,
`setx FLEET_BACKUP_DIR D:\fleet-backups`, then a new terminal): on another disk, or a lost disk takes both, and outside any git
repository, which is refused. From then on `prod release` and `prod deploy` take a backup first, and one that fails stops them
(`--even-without-backup` goes on). Without it they say in one line that they took none. «Release» on the page takes none, and
nothing takes one by the day yet.

Each backup is a folder, `fleet-backup-<UTC time>`:
- **In it:** `hub/`, with each SQLite database as it was at one moment (`VACUUM INTO`: the files of a running hub, copied as
  they are, can come out broken) and the small files (tokens, persona, pictures, domains, schedules); `mongo.archive.gz`, with every
  database of MongoDB (its users too, their passwords hashed; a restore leaves them out: make those you made yourself again);
  `postgres.dump`, with Postgres's `fleet` (another one you made is named, not copied); `postgres.roles.sql`, with Postgres's
  users but Fleet's own, their passwords hashed: a restore brings them back with what belongs to them; `backup.json`, with the
  release it was taken from, every file's SHA-256 and every table's rows; `READ-ME.txt`.
- **Not put back in Postgres:** what was set on the database itself and not on what is in it (`GRANT … ON DATABASE`,
  `ALTER DATABASE`, `ALTER ROLE … IN DATABASE`). On a new one, set it again: until then a
  database you closed to some of Postgres's users is open to all of them.
- **It counts only when it opens:** from the copy in your folder, every file is compared, every database checked and counted, and
  the dumps of both datastores read to their end. One that fails is removed, and says why. A database of the hub that is damaged,
  or gone since the backup before, fails it too. One that was emptied, or that the hub made anew at its start, opens like any
  other: only its rows, which the output prints, show that.
- **The last 7 are kept,** of each hub: a new, empty Fleet never removes those of the one before. An older one is removed only when
  Fleet can show that it made it and everything in it: a folder you added a file to stays, and is named.
- **It holds secrets in clear:** the hub's tokens, and all that you and your sessions wrote. Only your user of the computer may
  open it (an access list on Windows, modes 0700 and 0600 elsewhere). The rights are read back, and it says so when the disk did
  not keep them; that has not been tried on a FAT or exFAT disk, as many external ones are. A folder that syncs to a cloud sends
  all of that there. On Windows a folder whose path is longer than 215 letters is refused: no database would open in it.
- **Never in it, and yours to keep somewhere else:** the file of the vault's key, `/data/hub/vault.key` (below), and the file you
  gave `prod secrets`. Nor anything of a node, whose volume holds the accounts' Claude logins (P-3): log them in again.
- **The vault's key written somewhere else** (its bytes, or their base64) is looked for in the hub's other files, and one with it
  stays out and is named. It is looked for in the hub's databases too: one with it (you typed it into a prompt) is copied all the
  same, and the output and `READ-ME.txt` say that this backup can open its own vault. The datastores' dumps are not searched. What
  is looked for is the key in `/data/hub/vault.key`, whether or not it opens the vault. A hub that has none there (a restore without
  the key leaves it so) has nothing to look for: both then say that the key may be in the backup.

**Keep the vault's key** once, in a terminal of your own, never through an agent (its transcript would hold it): without that file,
the vault in a backup never opens. It prints 44 characters for your password manager; the key stays the same as long as the vault does.
```bash
FLEET_PROD_ALLOWED=$(npm run -s k8s -- prod allow) && export FLEET_PROD_ALLOWED     # «By hand»
MSYS_NO_PATHCONV=1 npm run k8s -- kubectl -n fleet-prod exec deploy/hub -- base64 /data/hub/vault.key
```

**See that a backup restores,** in a test environment, whose hub's data it replaces:
```bash
npm run k8s -- env up drill --stores
npm run k8s -- env restore drill --from D:/fleet-backups/fleet-backup-20260101T000000Z   # --vault-key <file>: the vault too
npm run k8s -- env down drill
```
With a backup of production in it, that environment is as private as production: take it down when you have looked. Leave the
vault's key out unless the vault is what you check: with it, the plugins send their real keys to the stand-ins. A restore that
fails removes what it brought into the pod, and says so when it could not; one you stop with Ctrl-C leaves it in `/data/restored`, until the next one or `env down`.

**Restore production** by hand (the owner's: it replaces the live data, so no command does it). On a new computer, «Setup» first.
Fleet must run the release `backup.json` names, or a newer one. In this repository's folder, in Git Bash or any shell but
PowerShell, whose pipes can break files:
```bash
b=/d/fleet-backups/fleet-backup-20260101T000000Z
(set -e              # the first step that fails ends it
export MSYS_NO_PATHCONV=1
k() { npm run -s k8s -- kubectl -n fleet-prod "$@"; }
FLEET_PROD_ALLOWED=$(npm run -s k8s -- prod allow)     # type fleet-prod («By hand»): it holds in this recipe alone
export FLEET_PROD_ALLOWED
trap 'k exec deploy/hub -- rm -rf /data/restored' EXIT     # if it ends early: your secrets and the key are in there
k exec deploy/hub -- sh -c 'rm -rf /data/restored && mkdir -m 700 /data/restored'
tar -C "$b" -cf - backup.json hub | k exec -i deploy/hub -- tar -xf - -C /data/restored
read -rs key         # paste the vault's key: nothing shows it
printf %s "$key" | k exec -i deploy/hub -- sh -c 'umask 077; base64 -d > /data/restored/hub/vault.key'
# all of it is checked first: nothing is replaced yet
k exec -i deploy/hub -- node --input-type=module - check /data/restored < tools/k8s/backup-in-pod.mjs
k exec -i deploy/postgres -- pg_restore -f /dev/null < "$b/postgres.dump"
gzip -t "$b/mongo.archive.gz"
k exec -i deploy/mongo -- sh -c 'mongorestore --archive --gzip --dryRun -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin' < "$b/mongo.archive.gz"
# from here on it is replaced
if [ -f "$b/postgres.roles.sql" ]; then       # an older backup has none
  k exec -i deploy/postgres -- psql -U fleet -d fleet -qX -v ON_ERROR_STOP=1 --single-transaction -f - < "$b/postgres.roles.sql"
fi
k exec -i deploy/postgres -- pg_restore --clean --if-exists --exit-on-error --single-transaction -U fleet -d fleet < "$b/postgres.dump"
k exec -i deploy/mongo -- sh -c 'mongorestore --archive --gzip --drop --nsExclude "admin.*" --nsExclude "config.*" -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin' < "$b/mongo.archive.gz"
k exec -i deploy/hub -- node --input-type=module - swap /data/restored < tools/k8s/backup-in-pod.mjs   # prints where the old data is
trap - EXIT
k exec deploy/hub -- sh -c 'kill 1')     # the hub starts again on the restored data
npm run k8s -- prod status       # half a minute later: the vault is open
```
`check` compares each of the hub's files with `backup.json`: when one did not arrive whole it names it, and nothing was replaced.
`swap` does the same again. A restore that ends early removes `/data/restored` from the hub's volume. When that fails too (the hub
does not answer, or you left the recipe waiting for over 15 minutes, which ends your yes), the backup and the key stay there until you allow it again and run
`MSYS_NO_PATHCONV=1 npm run k8s -- kubectl -n fleet-prod exec deploy/hub -- rm -rf /data/restored`.
What was there of the hub is in `/data/hub.before-<a number>` until you remove it; what was in the datastores is gone. A node that kept its own data reconnects by itself.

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
3. Back: `npm run k8s -- helm uninstall fleet -n fleet-prod --wait` (once allowed: «By hand»), `k3d cluster delete fleet` (it holds port 7300), then
   Compose's `up -d` ([README](../../deploy/docker/README.md)).

## What keeps it safe
- **A test environment is walled off** (`deploy/helm/fleet/templates/policy.yaml`): it reaches itself, DNS and the
  public internet; not production, this computer, its LAN, its tailnet, another environment or the cluster's API. It
  mounts nothing of this computer, holds no real secret (unless you restore production's backup in it), has a memory quota,
  and is removed by a job in the cluster when its time is up (`tools/k8s/cleanup.yaml`; the cluster refuses that job any
  other namespace).
- **Production accepts no pod of another namespace,** and its databases only the hub. Its image is built from a commit on
  `origin/main` and deployed by digest: an environment's image holds an agent's unreviewed files and is never used.
- **A command by hand asks a person before it changes production** («By hand»). That is a lock against accidents only.
- **Every address is on `127.0.0.1`,** which `tools/k8s/k8s.test.mjs` holds on what k3d is told to publish. Never publish an environment through Tailscale: its page has no password.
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
| `an earlier deploy was cut short` | helm was killed halfway, or runs in another terminal | The command it prints, once allowed («By hand»); the data stays |
| `not run: it does more than read, …`, `it may do more …`, `no list here has this verb, …`, `a file can name anything …` or `--raw can ask for anything, …` | The command could change production, or may reach it for want of a namespace, or a flag before its verb hides what it does, or the lock does not know its verb | In a test environment, `-n fleet-env-<name>`; the verb first; on production, «By hand» |
| `the backup failed, so production was not changed` | The folder's disk is away or full, or the hub or a datastore does not answer | What it says; `--even-without-backup` when the change is the cure |
| A pod stays `ContainerCreating`, `hostPath type check failed` | The cluster was made without production's volumes | `docker inspect k3d-fleet-server-0` shows what is mounted; make the cluster again |

**Wrong if:** a folder `prod backup` made does not restore into a new environment, or holds the file of the vault's key, or the key in one of the hub's files or databases without saying so, or says that it was looked for where the hub had none; or `env up` in a worktree with an uncommitted edit shows a page without that edit; or `curl` from a test
environment's pod gets an answer from production; or `npm run k8s -- kubectl --context <another> get ns` runs; or a `kubectl` or `helm` that changes production runs through this tool in a shell where nobody typed its name.
