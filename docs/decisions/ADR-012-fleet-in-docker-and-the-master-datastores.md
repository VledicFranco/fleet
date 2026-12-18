# ADR-012 · Fleet runs in Docker under fleet-keeper, and the master carries MongoDB and Postgres with pgvector

- **Status:** Accepted (2026-12-17, by the owner, «Dockerize the deployeables so that it is easy to deploy them. A
  redeploy with our canary release should be easy as well and explained in Claude.md. Also add a docker compose for the
  master and one for the slave nodes, so that it is easy to start them. The master node should have a mongodb and a
  postgres with vector capabilities to do vector searches algorithms, with prepared libraries to use them»)
- **Date:** 2026-12-17
- **Decided by:** the owner (the goal); the design by Lysica

## Context
- Fleet's deployables are the hub and the node; fleet-keeper runs either from a release and canaries every change
  (ADR-006, ADR-011). It refuses Windows (`packages/keeper/src/rules.ts`, `unsupportedPlatform`); a Linux container
  is where it belongs.
- A release is a commit of `FLEET_KEEPER_REPO` built under `FLEET_KEEPER_DATA` (`docs/spec.md` «Releases»): the keeper
  needs a git repository with history and a remote it can fetch without a prompt.
- A node runs the official `claude` binary in a PTY (P-4) and logs each account in through Claude Code's own `/login`
  (P-2, P-3): a container can do both; it must never be handed a credential.
- The hub has no store for documents or vectors beyond its SQLite files; the owner wants MongoDB and a vector database
  on the master, with code ready to use them.

## Decision
1. **One image, two targets** (`deploy/docker/Dockerfile`: `hub`, `node`), each running **fleet-keeper** as its main
   process. A redeploy is the canary release that already exists (the page's «Release» button, `POST /api/release
   {ref: "origin/main"}`, or Lysica's `fleet_release`): no image rebuild for a change to Fleet's code. The image is
   rebuilt only when the keeper, Node, Claude Code or the system packages change.
2. **The release repository lives in the data volume** (`/data/repo`), cloned on first start from the image's own
   checkout, its `origin` set to `FLEET_REPO_URL` (the public HTTPS URL by default), so releases and fetched commits
   survive a recreated container. Hub, node and keeper data are under `/data` in a named volume.
3. **Two compose files:** `compose.master.yml` (the hub, MongoDB, Postgres with pgvector) and `compose.node.yml` (one
   node). The master machine runs both when it also runs sessions.
4. **Safe defaults:** the hub is published on `127.0.0.1` unless `FLEET_BIND` says otherwise; MongoDB and Postgres are
   published nowhere (only the hub's network reaches them); every password comes from `.env`, and compose refuses to
   start without them. The hub's vault uses `FLEET_VAULT_KEY=file` in a container (no OS keychain there).
5. **`@fleet/datastores` (level 1, adapter):** `openMongo(url)` (the official driver) and `openVectorStore(url)`
   (`pg` and `pgvector`): collections of `{id, embedding, content, metadata}` with exact and approximate (HNSW,
   IVFFlat) nearest-neighbour search under cosine, L2 or inner-product distance, a metadata filter, and hybrid search
   (Postgres full text and vectors, fused by reciprocal rank). The hub opens them when `FLEET_MONGO_URL` and
   `FLEET_PG_URL` are set and reports their health at `GET /api/datastores` (owner only); a store that is down never
   stops the hub. Connection strings are never logged or returned.
6. **Sessions in a node container** see `FLEET_ROOTS=/work` (a host folder the owner mounts) and run browsers
   headless (`PLAYWRIGHT_MCP_HEADLESS`), with the browser installed in the image.

## Alternatives rejected
- **An image per release, redeployed by `docker compose pull && up`:** a stop-and-start with no canary, no rollback
  and dropped sessions: the opposite of ADR-006.
- **The keeper outside the containers, managing them:** a new orchestrator to write and secure, for what the keeper
  already does inside one.
- **A vector database other than pgvector (Qdrant, Milvus):** the owner asked for Postgres with vectors; one SQL store
  also serves the hybrid (full-text plus vector) search.

## Consequences
- A container keeps its data only in its volume: `docker compose down -v` deletes the vault, the accounts' logins and
  the releases.
- The vault's key and its database sit in the same volume in a container: it protects a copied `vault.db`, not a
  copied volume.
- MongoDB and Postgres are new things to back up; nothing in Fleet moves to them by this decision (the hub keeps its
  SQLite files); they are there for the owner's and the agents' own work.
- A Playwright upgrade in a release may need a browser the image does not have: rebuild the image then.

**Wrong if:** a commit pushed to `main` cannot reach a running container's hub through «Release» without rebuilding
the image, or `GET /api/datastores` reports either store down on a freshly started `compose.master.yml`.
