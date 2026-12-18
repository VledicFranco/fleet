#!/bin/sh
# The one check of FLEET_REPO_URL, used by the image's build (Dockerfile) and every start (entrypoint.sh), tested by
# tools/docker/repo-url.test.mjs. The URL lands in /data/repo's git config and the container's environment, which every
# session on a node can read: it must never carry a credential.
#   repo-url.sh check <url>   exit 0 when it may be used, 2 (with the reason on stderr) when it is refused
#   repo-url.sh show <url>    the URL with any user info, query and fragment taken out, for a log line
# Refused: a user name over http(s) anywhere in it (also after git's <transport>:: prefix), a password over any scheme,
# a query or fragment (?access_token=...), a password in an scp-style value, and any whitespace or control character
# (a value a quoted .env kept, which git would read as a path but still store). Allowed: a user name over ssh or scp-style (git@host:org/repo), which is
# no credential, as long as it is no token either: that the script cannot tell.
set -eu

show() {
  printf '%s' "$1" | tr -d '[:cntrl:]' | sed -E 's#([A-Za-z][A-Za-z0-9+.-]*://)[^/[:space:]]*@#\1#g; s#[?#].*#?<removed>#'
}

case "${1:-}" in
  show) show "${2:-}"; echo ;;
  check)
    url="${2:-}"
    if [ -z "$url" ]; then echo "FLEET_REPO_URL is empty" >&2; exit 2; fi
    # Also an scp-style value with a password (user:secret@host:org/repo): git cannot use it, but would store it.
    if printf '%s' "$url" | grep -Eiq '[[:space:][:cntrl:]]|[?#]|https?://[^/[:space:]]*@|[a-z][a-z0-9+.-]*://[^/@[:space:]]*:[^/[:space:]]*@|^[^/:@]*:[^/]*@[^/]*:'; then
      # Refused: the value itself is never printed (a form show cannot clean would leak).
      echo "FLEET_REPO_URL carries a credential, a query or fragment, or a space: take it out, every session could read it" >&2
      exit 2
    fi
    # A newline is a control character, but grep reads line by line: count the lines too.
    if [ "$(printf '%s' "$url" | wc -l)" -ne 0 ]; then echo "FLEET_REPO_URL spans several lines" >&2; exit 2; fi ;;
  *) echo "usage: repo-url.sh check|show <url>" >&2; exit 64 ;;
esac
