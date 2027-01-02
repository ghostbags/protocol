#!/bin/sh
set -eu

main=/app/packages/network/src/main.ts

if [ "${ROLE:-}" = relayer ]; then
  if [ -z "${RELAYER_KEY_LOCK_FILE:-}" ]; then
    echo "relayer: Set the environment variable RELAYER_KEY_LOCK_FILE to the lock file of the relayer key." >&2
    exit 1
  fi
  echo "relayer: waiting for the lock on the relayer key"
  exec flock --exclusive "$RELAYER_KEY_LOCK_FILE" node "$main"
fi

exec node "$main"
