#!/usr/bin/env sh
set -u

hook="${1:-manual}"
shift || true
root="$(git rev-parse --show-toplevel)"
log_file="$root/.git/bepow-ci.log"

log() {
  printf '%s [%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$hook" "$*" >> "$log_file"
}

env_tests=""
if [ -f "$root/.env" ]; then
  env_tests="$(sed -n 's/^BEPOW_TESTS=//p' "$root/.env" | tail -n 1)"
fi
tests="${BEPOW_TESTS:-${env_tests:-1}}"

if [ "$tests" != "0" ]; then
  if ! (cd "$root" && bun test); then
    log "tests failed; skipping Docker refresh"
    if [ "$hook" = "pre-push" ]; then
      exit 1
    fi
    exit 0
  fi
fi

if ! command -v docker >/dev/null 2>&1; then
  log "docker CLI not found; skipped"
  exit 0
fi

if ! docker info >/dev/null 2>&1; then
  log "docker daemon unavailable; skipped"
  exit 0
fi

if ! (cd "$root" && docker compose up -d --build --force-recreate); then
  log "docker compose refresh failed"
  exit 0
fi

log "docker compose refresh OK"
