# syntax=docker/dockerfile:1
# Fleet in Docker (ADR-012): one image, two targets, each running fleet-keeper as its main process.
#   hub:  fleet-keeper hub  (the hub, its canary releases; publish port 7300)
#   node: fleet-keeper node (the node, the official Claude Code, a headless browser for @playwright/mcp)
# Build from the repository root of a git clone (the context needs .git, never a worktree's .git file):
#   docker build -f deploy/docker/Dockerfile --target hub .
# A change to Fleet's code needs no new image: it is a release (deploy/docker/README.md). Rebuild when the keeper,
# Node, Claude Code, the browser or the system packages change.

ARG NODE_VERSION=24

# ---- base: Node, git, tini, and what `npm ci` of this repository needs (node-pty has no Linux prebuild) ----------
FROM node:${NODE_VERSION}-bookworm-slim AS base
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      git tar ca-certificates tini procps curl openssh-client python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
# The image's `node` user has uid 1000: it becomes `fleet`, who runs everything and owns /data.
ARG FLEET_USER=fleet
RUN groupmod -n "$FLEET_USER" node \
 && usermod -l "$FLEET_USER" -d "/home/$FLEET_USER" -m node \
 && install -d -o 1000 -g 1000 /data

# ---- checkout: a fresh clone of the context's committed HEAD, its branch's history only ---------------------------
# Never the context's working tree or its .git as they are: uncommitted edits, stashes, reflogs, other branches and
# the clone's own config stay on the build machine. This stage is not part of the image.
FROM base AS checkout
ARG FLEET_REPO_URL=https://github.com/VledicFranco/fleet.git
COPY . /ctx
# The URL is written into the image's checkout: never a credential in it (entrypoint.sh refuses one the same way).
RUN if printf '%s' "$FLEET_REPO_URL" | grep -Eiq '(^|::)(https?://[^/]*@|[a-z][a-z0-9+.-]*://[^/@]*:[^/]*@)|[?#]'; then \
      echo 'deploy/docker/Dockerfile: FLEET_REPO_URL carries a credential: take it out (it would be in the image)' >&2; exit 1; \
    fi
RUN test -d /ctx/.git || { echo 'deploy/docker/Dockerfile: build from a git clone (.git must be a folder: a worktree or a download will not do)' >&2; exit 1; } \
 && git clone --quiet --no-local --single-branch /ctx /src \
 && git -C /src remote set-url origin "$FLEET_REPO_URL" \
 && git -C /src log --oneline -1

# ---- manifests: only what `npm ci` reads, so the dependency layer is rebuilt only when they change ---------------
FROM base AS manifests
COPY --from=checkout /src/package.json /src/package-lock.json /src/
COPY --from=checkout /src/scripts /src/scripts
COPY --from=checkout /src/packages /src/packages
RUN cd /src && find packages -mindepth 2 -maxdepth 2 ! -name package.json ! -name bin -exec rm -rf {} +

# ---- fleet: the checkout in /opt/fleet (root's: what runs it cannot change it), its dependencies and its web UI ----
FROM base AS fleet
WORKDIR /opt/fleet
COPY --from=manifests /src ./
RUN npm ci --no-audit --no-fund
COPY --from=checkout /src ./
RUN git config --system --add safe.directory /opt/fleet \
 && git config --system --add safe.directory /opt/fleet/.git \
 && test -z "$(git -C /opt/fleet status --porcelain)" \
 && npm run build:web
RUN install -m 0755 /opt/fleet/deploy/docker/entrypoint.sh /usr/local/bin/fleet-entrypoint
ENV FLEET_REPO_URL=https://github.com/VledicFranco/fleet.git
WORKDIR /data
STOPSIGNAL SIGTERM

# ---- hub ----------------------------------------------------------------------------------------------------------
FROM fleet AS hub
# The keeper owns the public port inside the container (the entrypoint sets FLEET_VAULT_KEY=file: no OS keychain).
ENV FLEET_HUB_HOST=0.0.0.0 \
    FLEET_HUB_PORT=7300
USER fleet
VOLUME /data
EXPOSE 7300
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD curl -fsS -o /dev/null http://127.0.0.1:7300/ || exit 1
ENTRYPOINT ["tini", "--", "/usr/local/bin/fleet-entrypoint"]
CMD ["hub"]

# ---- node ---------------------------------------------------------------------------------------------------------
FROM fleet AS node
# Claude Code, the official way (P-4), at the version Fleet's screen classifier and fake-claude are taken from.
# Never logged in here: each account logs in through its own /login, from the page (P-2, P-3).
ARG CLAUDE_CODE_VERSION=2.1.341
RUN npm install -g --no-audit --no-fund "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
 && npm cache clean --force \
 && claude --version
# The browser a session's @playwright/mcp drives (ADR-010), installed with the playwright-core that MCP carries.
# amd64: Google Chrome stable (a channel, not a build pinned to one Playwright: it survives a release that moves
# @playwright/mcp). arm64 has no Chrome for Linux: Chromium, pinned to this image's Playwright; a release that moves
# it needs a new image (ADR-012, Consequences). The choice is written to /etc/fleet/browser for the entrypoint.
ARG TARGETARCH
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright
RUN core="$(cd /opt/fleet/packages/node && node -p "require('path').dirname(require.resolve('playwright-core/package.json', { paths: [require('path').dirname(require.resolve('@playwright/mcp/package.json'))] }))")" \
 && if [ "$TARGETARCH" = "arm64" ]; then browser=chromium; else browser=chrome; fi \
 && node "$core/cli.js" install --with-deps "$browser" \
 && install -d /etc/fleet && echo "$browser" > /etc/fleet/browser \
 && rm -rf /var/lib/apt/lists/*
# Sessions see /work (a host folder the owner mounts) and run browsers headless; the image's Claude Code is the
# version it was built with (a new one is a new image), so it does not update itself.
# Chrome's sandbox stays on (Chromium's too, which @playwright/mcp would otherwise run without one on Linux): a page
# that exploits the renderer must not reach the accounts' logins in /data. It needs user namespaces, which Docker's
# default seccomp profile refuses: compose.node.yml runs the container with seccomp-chrome.json, which allows them.
ENV FLEET_ROOTS=/work \
    PLAYWRIGHT_MCP_HEADLESS=true \
    PLAYWRIGHT_MCP_SANDBOX=true \
    DISABLE_AUTOUPDATER=1
RUN install -d -o 1000 -g 1000 /work
USER fleet
VOLUME /data
ENTRYPOINT ["tini", "--", "/usr/local/bin/fleet-entrypoint"]
CMD ["node"]
