#!/bin/sh
set -eu

main=/app/packages/network/src/main.ts

run_with_key_lock() {
  role=$1
  key=$2
  lock_variable=$3
  lock_file=$4
  if [ -z "$lock_file" ]; then
    echo "$role: Set the environment variable $lock_variable to the lock file of the $key." >&2
    exit 1
  fi
  exec 9>>"$lock_file"
  if ! flock --exclusive --nonblock 9; then
    echo "$role: another process holds the lock on the $key. Waiting for it."
    flock --exclusive 9
  fi
  exec node "$main"
}

case "${ROLE:-}" in
  relayer) run_with_key_lock relayer "relayer key" RELAYER_KEY_LOCK_FILE "${RELAYER_KEY_LOCK_FILE:-}" ;;
  screener) run_with_key_lock screener "screener sender key" SCREENER_KEY_LOCK_FILE "${SCREENER_KEY_LOCK_FILE:-}" ;;
esac

exec node "$main"
