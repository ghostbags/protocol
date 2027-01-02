#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "usage: smoke-image.sh <image> [platform] [host port]" >&2
  exit 2
fi

image="$1"
platform="${2:-}"
port="${3:-18080}"
name="${SMOKE_CONTAINER:-network-smoke-verifier}"
keep_alive_wait=17

platform_args=()
if [ -n "$platform" ]; then
  platform_args=(--platform "$platform")
fi

cleanup() {
  docker rm --force "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

fail() {
  echo "smoke: $1" >&2
  docker logs "$name" >&2 2>&1 || true
  exit 1
}

echo "smoke: an unknown ROLE stops with a clear message"
unknown=$(docker run --rm "${platform_args[@]}" -e ROLE=unknown "$image" 2>&1) && fail "an unknown ROLE did not fail"
case "$unknown" in
  *'The role "unknown" is unknown. Set ROLE to one of:'*) ;;
  *) fail "unexpected output for an unknown ROLE: $unknown" ;;
esac

echo "smoke: make a test committee with public test seeds"
committee=$(docker run --rm "${platform_args[@]}" --workdir /app/packages/network --entrypoint node "$image" \
  --input-type=module -e '
    import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
    const hex = (bytes) => "0x" + Buffer.from(bytes).toString("hex");
    const seeds = [0xa1, 0xa2, 0xa3].map((fill) => new Uint8Array(32).fill(fill));
    console.log(hex(seeds[0]));
    console.log(seeds.map((seed) => hex(ml_dsa65.keygen(seed).publicKey)).join(","));
  ')
VERIFIER_MLDSA_KEY=$(echo "$committee" | sed -n 1p)
VERIFIER_COMMITTEE_PUBLIC_KEYS=$(echo "$committee" | sed -n 2p)
export VERIFIER_MLDSA_KEY VERIFIER_COMMITTEE_PUBLIC_KEYS

echo "smoke: start a verifier node"
docker run --detach "${platform_args[@]}" --name "$name" \
  --publish "127.0.0.1:$port:8080" \
  --tmpfs /data:uid=1000,gid=1000 \
  -e ROLE=verifier \
  -e VERIFIER_NODE_ID=1 \
  -e VERIFIER_MLDSA_KEY \
  -e VERIFIER_COMMITTEE_PUBLIC_KEYS \
  -e VERIFIER_NONCE_FILE=/data/nonce.json \
  -e VERIFIER_NODE_URLS=http://127.0.0.1:8080,http://127.0.0.1:8081,http://127.0.0.1:8082 \
  -e RPC_URL=http://127.0.0.1:8545 \
  "$image" >/dev/null

health=""
attempt=0
while [ "$attempt" -lt 120 ]; do
  health=$(curl --silent --fail "http://127.0.0.1:$port/health" || true)
  [ -n "$health" ] && break
  attempt=$((attempt + 1))
  sleep 1
done
case "$health" in
  *'"service":"verifier"'*'"nodeId":1'*) echo "smoke: health $health" ;;
  *) fail "the health route did not respond" ;;
esac

echo "smoke: wait up to $keep_alive_wait s for a keep-alive comment on the pending feed"
feed=$(curl --silent --no-buffer --max-time "$keep_alive_wait" "http://127.0.0.1:$port/pending" || true)
case "$feed" in
  *": keep-alive"*) echo "smoke: got a keep-alive comment" ;;
  *) fail "no keep-alive comment in $keep_alive_wait s" ;;
esac

if grep --quiet --ignore-case "$VERIFIER_MLDSA_KEY" <<<"$(docker logs "$name" 2>&1)"; then
  fail "the log holds the node seed"
fi

docker stop --time 10 "$name" >/dev/null
stopped=$(docker logs "$name" 2>&1)
case "$stopped" in
  *"verifier: stopped"*) echo "smoke: the node stopped on SIGTERM" ;;
  *) fail "the node did not stop cleanly" ;;
esac

echo "smoke: pass ${platform:-native}"
