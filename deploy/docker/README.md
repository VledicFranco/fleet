# Fleet in Docker

**The owner's master runs on the local Kubernetes cluster** ([`kubernetes.md`](../../docs/standards/kubernetes.md), ADR-015),
from the same image and **on the same volumes**: ⛔ never `docker compose up` `fleet-master` or `fleet-node` there while the
cluster runs them, two databases on the same files destroy them. This page is for a computer that only runs a node, or a master without a cluster.

The hub and the nodes as containers, each run by **fleet-keeper**, so Fleet keeps releasing itself with canaries and
rollbacks inside them ([ADR-012](../../docs/decisions/ADR-012-fleet-in-docker-and-the-master-datastores.md),
[ADR-006](../../docs/decisions/ADR-006-canary-releases-through-fleet-keeper.md)). The **master** runs the hub, MongoDB
and Postgres with pgvector; a **node** runs Claude Code sessions. A computer that is both runs both compose files.

Redeploying Fleet is a **release**, not a new image. Rebuild the image only when something a release cannot replace
changes (below).

## The files

| File | What it is |
|---|---|
| `Dockerfile` | One image, two targets. `hub`: fleet-keeper running the hub, port 7300. `node`: fleet-keeper running a node, with Claude Code (pinned by `CLAUDE_CODE_VERSION`) and the browser for `@playwright/mcp` (Google Chrome on amd64, Chromium on arm64), sandboxed and headless. Both: Node 24 on Debian bookworm, git, tini, the build tools `npm ci` needs; in `/opt/fleet` (root's), a fresh clone of the context's **committed** HEAD (its branch's history; uncommitted edits, stashes and other branches stay out), dependencies installed and the web UI built; everything runs as `fleet` (uid 1000). |
| `entrypoint.sh` | The container's main process (under tini). First start: clones `/opt/fleet` into `/data/repo`, the release repository. Every start: sets its `origin` to `FLEET_REPO_URL`, fetches it and the image's own commit, then `exec`s fleet-keeper with its data in `/data`. |
| `compose.master.yml` | `hub` (published on `${FLEET_BIND}:${FLEET_PORT}`, default `127.0.0.1:7300`), `mongo` (mongo:8) and `postgres` (pgvector/pgvector:pg17): MongoDB and Postgres only on `stores`, an internal network the hub alone joins; the hub also on the network `fleet-master` (`FLEET_MASTER_NETWORK`), where nodes on this computer dial it. No node, and so no session, can reach the stores; the hub gets `FLEET_MONGO_URL` and `FLEET_PG_URL`, and starts whether or not they are up. |
| `compose.master.dev.yml` | Optional override: publishes MongoDB and Postgres on `127.0.0.1` (`FLEET_MONGO_PORT`, `FLEET_PG_PORT`) for local tools (they also join a network of their own, `published`: Docker publishes no port of a container that is only on an internal network). |
| `compose.node.yml` | One `node`, its data volume, the host folder `FLEET_WORK` mounted at `/work` (the only folder its sessions may use), `seccomp-chrome.json`, `no-new-privileges`, and every capability dropped but `SYS_CHROOT` (below, «Security»). |
| `compose.node.local.yml` | Override for a node on the master's computer: joins the master's network and dials `ws://hub:7300`. |
| `seccomp-chrome.json`, `make-seccomp.mjs` | Docker's default seccomp profile (29.5.3) plus one rule allowing `clone`, `unshare` and `setns`, so Chrome's sandbox can make its user namespaces without giving the container `CAP_SYS_ADMIN`; the script that makes it from Docker's. |
| `postgres-init/01-vector.sql` | `CREATE EXTENSION IF NOT EXISTS vector` in the `fleet` database, run once on an empty Postgres volume. |
| `.env.example` | Every setting of both compose files, with how to make the secrets. Copy it to `.env` (gitignored). |

`.dockerignore` (at the repository root) keeps `node_modules`, builds, `tmp/`, every `.env`, `.npmrc`,
`secrets.json`, `*.pem` and `*.key`, and `.fleet/` out of the build context; it keeps `.git`.

`FLEET_REPO_URL` must never carry a credential (no `https://user:token@…`): it is written into `/data/repo`'s git
config and the container's environment, which every session on a node can read. Use a public URL, or ssh with a deploy
key (`ssh://git@host/…`, `git@host:org/repo.git`: a user name there is allowed, but must never be a token).
`repo-url.sh` refuses a user name over http(s), a password over any scheme, a query or fragment (`?access_token=…`)
and any space or control character; the image's build and every start run it, and log lines show the URL with user
info, query and fragment removed.

## First deploy

From a **git clone** of Fleet, at the commit you want (the image is built from the committed HEAD; a worktree's `.git`
file or a downloaded archive will not build). Docker with the Linux engine (Docker Desktop on Windows and macOS).

```bash
cp deploy/docker/.env.example deploy/docker/.env
# fill it in; make each secret with:  openssl rand -hex 32
docker compose -f deploy/docker/compose.master.yml --env-file deploy/docker/.env up -d --build
```

The page is at `http://127.0.0.1:7300` (or `FLEET_BIND:FLEET_PORT`); it opens with no password (ADR-013), so keep `FLEET_BIND` on loopback or a VPN address, never `0.0.0.0`. To reach it
from a phone, publish it to your tailnet ([`docs/hosting.md`](../../docs/hosting.md) §1), never to the internet.

A node on the master's computer joins the master's network (after the master is up):

```bash
mkdir -p deploy/docker/work          # or FLEET_WORK; on Linux: sudo chown 1000:1000 <it>
docker compose -f deploy/docker/compose.node.yml -f deploy/docker/compose.node.local.yml --env-file deploy/docker/.env up -d --build
```

A node on another computer: the same `FLEET_NODE_TOKEN`, `FLEET_HUB_URL` the hub as that computer reaches it (its
tailnet address, say), and `compose.node.yml` alone.

Then add an account on the page and log it in there: Claude Code's own `/login` runs in the node container (P-2). No
Claude credential is ever given to a container, mounted into it or read from your computer (P-3); each account's
login lives in the node's volume.

## Redeploy: the canary release

A new version of Fleet goes in through the keeper, exactly as outside Docker ([`docs/spec.md`](../../docs/spec.md)
«Releases»): the keeper fetches the commit into `/data/repo`, builds it under `/data/keeper/releases/`, starts a second
hub beside the running one, switches over once it answers, watches it, commits (or rolls back), and then the nodes
move one at a time.

- **On the page:** «Release» (it releases `origin/main`).
- **From a shell**, with the owner token (`FLEET_OWNER_TOKEN`; if you left it unset, it is in the hub's
  `/data/hub/secrets.json`):

  ```bash
  curl -X POST http://127.0.0.1:7300/api/release \
    -H "authorization: Bearer $FLEET_OWNER_TOKEN" -H 'content-type: application/json' \
    -d '{"ref":"origin/main"}'          # or a full commit sha
  curl -H "authorization: Bearer $FLEET_OWNER_TOKEN" http://127.0.0.1:7300/api/release   # its progress
  docker compose -p fleet-master logs -f hub                                              # the keeper's log
  ```

A release is fetched from `FLEET_REPO_URL`: push the commit there first, or release a full sha the repository already
has (the image's own commit always is).

## Upgrade: rebuild the image

Only for what a release cannot replace: **the keeper** (`packages/keeper`), **Node**, **Claude Code**
(`--build-arg CLAUDE_CODE_VERSION=…`), **the browser** (a release that moves `@playwright/mcp` to a Playwright whose
Chromium the arm64 image lacks; amd64's Chrome follows its own channel), or the **system packages**.

```bash
git pull
docker compose -f deploy/docker/compose.master.yml --env-file deploy/docker/.env up -d --build
docker compose -f deploy/docker/compose.node.yml --env-file deploy/docker/.env up -d --build   # + -f compose.node.local.yml on the master's computer
```

A recreated container keeps its volume: the keeper starts the release it had committed (not the image's checkout),
so a rebuild changes the keeper and the tools, not the Fleet that runs. Release again to move Fleet too. A node
restarted this way stops its sessions first and resumes them when it starts again.

## Where the data lives

| Volume (compose project `fleet-master` / `fleet-node`) | Holds |
|---|---|
| `fleet-hub-data` → `/data` | `repo/` (the release repository), `keeper/` (releases, `hub.json`), `hub/` (`fleet.db`, `memory.db`, `secrets.json`, `vault.db` and its key `vault.key`, Lysica's `persona.json` and pictures, the embedding model, and `domains.json` and `time-place.json` if you write them) |
| `fleet-node-data` → `/data` | `repo/`, `keeper/` (releases, `node-<name>.json`), `node/` (`state.json`, each account's `CLAUDE_CONFIG_DIR` with its login, browser profiles) |
| `fleet-mongo-data`, `fleet-pg-data` | MongoDB's and Postgres's databases |
| `FLEET_WORK` (a host folder) | the sessions' work, at `/work` |

Your domains ([`docs/spec.md`](../../docs/spec.md) «Domains») go in the hub's volume, and it reads them when it starts:
`docker compose -p fleet-master cp domains.json hub:/data/hub/domains.json`, then `docker compose -p fleet-master restart hub`.
Before the first file, rebuild the image once (above): an older keeper takes a hub that refuses the file for a broken
release, and starts the one before it.
Your schedules and weather (`docs/spec.md` «Time and weather») go the same way as `time-place.json`, and need no restart.
In the cluster it is done [another way](../../docs/standards/kubernetes.md) («Your domains»).
`FLEET_DOMAINS` in `.env` names another path, inside the container: one that is not there stops the hub's start.

`docker compose … down` keeps the volumes; **`down -v` deletes them**: the vault, every account's login, the
releases and the databases. The vault's key sits in the same volume as the vault (no OS keychain in a container): it
protects a copied `vault.db`, not a copied volume.

## Back up

**In the cluster** (the owner's master): `npm run k8s -- prod backup <folder>`, while Fleet runs
([`kubernetes.md`](../../docs/standards/kubernetes.md), «Back up and restore»). What follows is for a master that runs here, in Compose.

Stop the hub (its databases, copied while it writes, can come out broken), copy its data without the vault's key, start it again:

```bash
export MSYS_NO_PATHCONV=1      # Git Bash on Windows: leave /data alone
docker compose -p fleet-master exec -T hub sh -c 'cat /data/keeper/hub.json 2>/dev/null || git -C /opt/fleet rev-parse HEAD' > fleet-release.txt
docker compose -p fleet-master stop hub
if [ -z "$(docker ps -q --filter volume=fleet-master_fleet-hub-data)" ]; then
  docker run --rm -v fleet-master_fleet-hub-data:/data:ro debian:bookworm-slim \
    tar -C /data --exclude='vault.key*' --exclude=hub/models -czf - hub > fleet-hub-data.tgz
  docker compose -p fleet-master start hub
else echo 'something else has the volume open: nothing was copied, and the hub stays stopped'; fi
docker compose -p fleet-master exec -T mongo sh -c 'mongodump --archive --gzip -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin' > mongo.archive.gz
docker compose -p fleet-master exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -Fc fleet' > fleet.pgdump
docker compose -p fleet-master exec -T postgres sh -c 'pg_dumpall -U "$POSTGRES_USER" --roles-only | grep -vE "^(CREATE|ALTER) ROLE $POSTGRES_USER( WITH .*)?;$"' > fleet.pgroles.sql
```

While anything else has the volume open, nothing is copied and this hub is not started on it; the cluster has, when production
runs there. `fleet-release.txt` names the release it came from (`current`). `mongo.archive.gz` has every database of MongoDB,
`fleet.pgdump` only Postgres's `fleet`, `fleet.pgroles.sql` Postgres's users but Fleet's own, their passwords hashed. A restore
leaves out the users you made in MongoDB and what was set on Postgres's database itself ([`kubernetes.md`](../../docs/standards/kubernetes.md)
names it). They hold all you wrote and the hub's tokens, in clear: keep them where your secrets go. Only the file of the vault's key
is left out: nothing looks for the key in the rest. Keep it in another place, or the vault in the archive never opens. This
prints it, for your eyes only:
`docker run --rm -v fleet-master_fleet-hub-data:/data:ro debian:bookworm-slim base64 /data/hub/vault.key`.

To put it back, on that release or a newer one (the block ends at the first step that fails, also when something else has the
volume open: what was there is then in place, or in `/data/hub.before`):

```bash
(set -e
gzip -t fleet-hub-data.tgz mongo.archive.gz      # what is cut short is found before anything is replaced
docker compose -p fleet-master exec -T postgres pg_restore -f /dev/null < fleet.pgdump
docker compose -p fleet-master stop hub
test -z "$(docker ps -q --filter volume=fleet-master_fleet-hub-data)"
docker run --rm -i -v fleet-master_fleet-hub-data:/data debian:bookworm-slim sh -c 'mv /data/hub /data/hub.before && tar -C /data -xzf -' < fleet-hub-data.tgz
read -rs key         # paste the vault's key: nothing shows it
printf %s "$key" | docker run --rm -i -u 1000 -v fleet-master_fleet-hub-data:/data debian:bookworm-slim sh -c 'umask 077; base64 -d > /data/hub/vault.key'
docker compose -p fleet-master exec -T mongo sh -c 'mongorestore --archive --gzip --drop --nsExclude "admin.*" --nsExclude "config.*" -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin' < mongo.archive.gz
if [ -f fleet.pgroles.sql ]; then      # an older copy has none; «already exists» of a user is no error
  docker compose -p fleet-master exec -T postgres sh -c 'psql -qX -U "$POSTGRES_USER" -d fleet' < fleet.pgroles.sql
fi
docker compose -p fleet-master exec -T postgres sh -c 'pg_restore --clean --if-exists -U "$POSTGRES_USER" -d fleet' < fleet.pgdump
docker compose -p fleet-master start hub)
```

⛔ Never copy a node's volume: it holds the accounts' Claude logins (P-3). Log them in again from the page.

## Security

What the containers guarantee, and what they do not (`tools/docker/compose.test.mjs` checks the first four):

- **The stores are the hub's alone.** MongoDB and Postgres publish no port and sit only on the internal `stores`
  network; nodes, even on the master's own network, cannot resolve or reach them. Not with `compose.master.dev.yml` on
  Docker Desktop: its loopback ports are reachable from every container there through `host.docker.internal`, node
  sessions included, so the passwords become the only guard (and the override gives the stores outbound internet).
  Use it on a master with no node beside it, or on Docker Engine on Linux (not Docker Desktop for Linux, which runs a
  VM like the others).
- **The hub's page is on loopback** (`FLEET_BIND` defaults to `127.0.0.1`); reach it from elsewhere through your
  tailnet, never by binding it to every address.
- **No privilege in the node.** Everything runs as uid 1000 with `no-new-privileges` (no setuid binary works) and every
  capability dropped but `SYS_CHROOT`: Docker's seccomp profile allows `chroot` only to a container that keeps it, and
  Chrome's sandbox chroots its zygote inside its own user namespace (without it: `Check failed: sys_chroot`). No process
  holds it in the container's namespace.
- **The trade-off of Chrome's sandbox.** `seccomp-chrome.json` lets any process in the node container make user
  namespaces (`clone`, `unshare`, `setns`), not only Chrome: a sandboxed renderer (a page that exploits it does not
  get the accounts' logins) in exchange for the user-namespace kernel surface, open to all session code in that
  container. Keep the host's kernel patched. The alternative: `PLAYWRIGHT_MCP_SANDBOX=false` in the node's environment
  and `FLEET_SECCOMP` set to Docker's own default profile (`make-seccomp.mjs` says where to get it; never
  `unconfined`): that closes the surface, and the browser runs without its sandbox (Troubleshooting says what that
  costs).
- **A session has the node's full rights.** Fleet strips its secrets from a session's environment, but a session runs
  as the node's own uid: it can read the node's token in `/proc/1/environ`, every account's login and the releases in
  `/data`. The strip guards against careless leaks (a printed environment, a log), not a hostile session
  ([ADR-012](../../docs/decisions/ADR-012-fleet-in-docker-and-the-master-datastores.md), Consequences).
- **`FLEET_REPO_URL` carries no credential** (above).

## Troubleshooting

- **The build stops at "build from a git clone".** The context has no `.git` folder: build from a real clone.
- **`set FLEET_… in .env`.** A required setting is empty; compose refuses to start without it.
- **The hub restarts in a loop.** `docker compose -p fleet-master logs hub`: lines from `[fleet-entrypoint]`,
  `[fleet-keeper]` and `[fleet-hub]` say which step failed. A release that keeps dying is rolled back by the keeper.
- **A release fails with "could not read origin/main" or "not in /data/repo".** The container cannot reach
  `FLEET_REPO_URL` (a proxy, DNS), or the commit is not pushed there. Release a full sha the repository has, or fix
  the network.
- **The node never appears on the page.** Check `FLEET_HUB_URL` and `FLEET_NODE_TOKEN` (the node's log says what the
  hub answered). On the master's computer, use `compose.node.local.yml`: `host.docker.internal` reaches a hub
  published on `127.0.0.1` on Docker Desktop, but not on Linux. `network fleet-master declared as external, but could
  not be found`: start the master first (or set `FLEET_MASTER_NETWORK` to its network's name).
- **Lysica's fleet tools cannot reach the hub.** Her MCP server calls `FLEET_HUB_PUBLIC_URL`, by default
  `http://hub:7300`, right for a node started with `compose.node.local.yml`. If she runs on a node elsewhere, set it to
  the hub's address as that node reaches it.
- **Sessions cannot write in `/work`.** The host folder must be writable by uid 1000 (`sudo chown 1000:1000 <folder>`
  on Linux; Docker Desktop maps it for you). The node's log warns at start.
- **The browser does not start** ("Failed to move to new namespace", "No usable sandbox"). Chrome's sandbox is on
  (`PLAYWRIGHT_MCP_SANDBOX=true`) and needs user namespaces: the container must run with `seccomp-chrome.json`
  (compose.node.yml does; `docker run` needs `--security-opt seccomp=deploy/docker/seccomp-chrome.json`, plus, for the rest of «Security»,
  `--security-opt no-new-privileges:true --cap-drop ALL --cap-add SYS_CHROOT`), and the host
  must allow unprivileged user namespaces (some Linux hosts restrict them with AppArmor:
  `kernel.apparmor_restrict_unprivileged_userns`). If you cannot allow them, `PLAYWRIGHT_MCP_SANDBOX=false` in the
  node's environment runs the browser without its sandbox: a page that exploits it then has the node's rights,
  every account's login included. A Chromium build missing after a release (arm64) means rebuilding the image.
- **Disk.** Each release holds its own `node_modules` (shared with the release before when the lockfile is the same);
  the keeper keeps the three newest and those in use.
