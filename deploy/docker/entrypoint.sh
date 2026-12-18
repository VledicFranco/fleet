#!/bin/sh
# The container's main process (under tini): prepares /data, then becomes fleet-keeper for its role (ADR-012).
#   - /data/repo: the release repository, cloned once from the image's checkout (/opt/fleet) with its history, its
#     `origin` set to FLEET_REPO_URL at every start (the keeper reads remote branches at the URL it finds at start).
#   - /data/keeper: releases and state; /data/hub or /data/node: the hub's or the node's own data.
# `exec`: the keeper is tini's child and gets docker stop's SIGTERM itself (it stops what it runs, then exits).
set -eu

role="${1:-}"
case "$role" in
  hub|node) ;;
  *) echo "usage: fleet-entrypoint hub|node" >&2; exit 2 ;;
esac

if [ ! -w /data ]; then
  echo "[fleet-entrypoint] /data is not writable by uid $(id -u): mount a volume there (compose does)" >&2
  exit 2
fi

# git runs here without the container's environment (its tokens and passwords): the repository's config is writable
# by anything running as this user, as the keeper's own builds assume (packages/keeper, buildEnv).
g() { env -i PATH="$PATH" HOME="${HOME:-/tmp}" GIT_TERMINAL_PROMPT=0 GIT_NO_REPLACE_OBJECTS=1 "$@"; }

# FLEET_REPO_URL must never carry a credential: it would land in /data/repo's config and the container's environment,
# which every session on a node can read. Refused before anything stores it; printed with any user info taken out.
repo_shown="$(printf '%s' "$FLEET_REPO_URL" | sed -E 's#((^|::)[A-Za-z][A-Za-z0-9+.-]*://)[^/]*@#\1#g; s#[?#].*#?<removed>#')"
# A user name over http(s), a password over anything (any case, after git's <transport>:: prefix too), or a query or
# fragment (?access_token=...) is refused; ssh://git@host is not a credential.
if printf '%s' "$FLEET_REPO_URL" | grep -Eiq '(^|::)(https?://[^/]*@|[a-z][a-z0-9+.-]*://[^/@]*:[^/]*@)|[?#]'; then
  echo "[fleet-entrypoint] FLEET_REPO_URL ($repo_shown) carries a credential: take it out, every session could read it" >&2
  exit 2
fi
echo "[fleet-entrypoint] releases come from $repo_shown"

repo=/data/repo
if [ ! -d "$repo/.git" ]; then
  echo "[fleet-entrypoint] first start: cloning the image's checkout into $repo"
  rm -rf "$repo.tmp"
  g git clone --quiet --no-hardlinks /opt/fleet "$repo.tmp"
  mv "$repo.tmp" "$repo"
fi
g git -C "$repo" remote set-url origin "$FLEET_REPO_URL"
# The commit this image was built from, kept by a ref of its own (a rebuild from a commit the remote does not have
# stays releasable by sha, and git gc keeps it).
g git -C "$repo" fetch --quiet --no-tags /opt/fleet +HEAD:refs/fleet/image || echo "[fleet-entrypoint] could not fetch the image's commit" >&2
# Best effort: the keeper fetches again when a release asks for a commit it does not have.
if ! g timeout 60 git -C "$repo" fetch --quiet --prune origin; then
  echo "[fleet-entrypoint] could not fetch $repo_shown now (offline?); releases fetch it again" >&2
fi

export FLEET_KEEPER_REPO="$repo"
export FLEET_KEEPER_DATA=/data/keeper
if [ "$role" = hub ]; then
  export FLEET_HUB_DATA="${FLEET_HUB_DATA:-/data/hub}"
  # No OS keychain in a container: the vault's key is <hub data>/vault.key (ADR-010), in the same volume.
  export FLEET_VAULT_KEY="${FLEET_VAULT_KEY:-file}"
else
  export FLEET_NODE_DATA="${FLEET_NODE_DATA:-/data/node}"
  # The browser this image installed (Dockerfile), unless the owner chose another.
  if [ -z "${FLEET_BROWSER:-}" ] && [ -r /etc/fleet/browser ]; then
    FLEET_BROWSER="$(cat /etc/fleet/browser)"
    export FLEET_BROWSER
  fi
  for root in $(echo "${FLEET_ROOTS:-}" | tr ',' ' '); do
    [ -w "$root" ] || echo "[fleet-entrypoint] $root is not writable by uid $(id -u): sessions cannot work there (chown the host folder to 1000)" >&2
  done
fi

cd /data
exec node /opt/fleet/packages/keeper/bin/fleet-keeper.mjs "$role"
