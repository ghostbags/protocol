#!/bin/sh
set -eu

main=/app/packages/network/src/main.ts

if [ "${ROLE:-}" = relayer ]; then
  if [ -z "${RELAYER_KEY_LOCK_FILE:-}" ]; then
    echo "relayer: Set the environment variable RELAYER_KEY_LOCK_FILE to the lock file of the relayer key." >&2
    exit 1
  fi
  exec 9>>"$RELAYER_KEY_LOCK_FILE"
  if ! flock --exclusive --nonblock 9; then
    echo "relayer: another process holds the lock on the relayer key. Waiting for it."
    flock --exclusive 9
  fi
  exec node "$main"
fi

exec node "$main"
