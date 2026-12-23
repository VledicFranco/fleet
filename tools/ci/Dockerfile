# Local CI's image (tools/ci/run.mjs): Playwright's browsers and libraries, Node 24, what node-pty compiles with, and
# this lockfile's dependencies already installed in /w. Its tag is a hash of everything copied here, so it is built
# only when a dependency changes; every lane then starts with node_modules in place, in a copy of its own.
ARG PLAYWRIGHT_VERSION
FROM node:24-bookworm-slim AS node

# The chart's tests render it (tools/k8s/chart.test.mjs).
FROM alpine/helm:3.19.0 AS helm

FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-noble
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=helm /usr/bin/helm /usr/local/bin/helm
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
# fonts-dejavu-core: the page's letters here are DejaVu Sans, as on GitHub's computer and many a Linux desktop: 15% wider
# than Segoe UI, Arial or Roboto. A layout that only holds with narrow letters is red here, not after the push.
RUN ln -sf ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -sf ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && apt-get update -qq && apt-get install -y -qq --no-install-recommends build-essential python3 procps fonts-dejavu-core >/dev/null \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -o pwuser -g pwuser /w
# Not root: root writes through a read-only file, and a test proves shared dependencies are read-only (ADR-011).
USER pwuser
# HOME comes from the user itself.
ENV CI=true
WORKDIR /w
COPY --chown=pwuser:pwuser . ./
RUN npm ci --no-audit --no-fund \
 && git config --global --add safe.directory '*' \
 && git config --global user.name local-ci && git config --global user.email local-ci@example.com
