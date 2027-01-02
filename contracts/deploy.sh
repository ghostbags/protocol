#!/usr/bin/env bash
set -euo pipefail

OKLINK_API=https://www.oklink.com/api/v5/explorer/contract/verify-source-code-plugin

usage() {
  echo "Usage: contracts/deploy.sh <local|testnet|mainnet> <DeployScript>" >&2
  echo "Example: contracts/deploy.sh testnet DeploySample" >&2
  exit 2
}

fail() {
  echo "deploy: $1" >&2
  exit 1
}

[ "$#" -eq 2 ] || usage
network=$1
script=$2
[[ "$script" =~ ^[A-Za-z0-9_]+$ ]] || fail "the script name must be a contract name such as DeploySample"

contracts_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root_dir=$(dirname "$contracts_dir")
cd "$contracts_dir"
[ -f "script/$script.s.sol" ] || fail "script/$script.s.sol does not exist"

case "$network" in
  local)
    chain_id=31337
    key_name=LOCAL_DEPLOYER_KEY
    rpc_url=${LOCAL_RPC:-}
    [ -n "$rpc_url" ] || fail "set LOCAL_RPC to the URL of the local node"
    ;;
  testnet)
    chain_id=1952
    key_name=TESTNET_DEPLOYER_KEY
    rpc_url=${XLAYER_TESTNET_RPC:-https://testrpc.xlayer.tech}
    oklink_url=$OKLINK_API/XLAYER_TESTNET
    explorer_key=${XLAYER_TESTNET_EXPLORER_API_KEY:-}
    ;;
  mainnet)
    chain_id=196
    key_name=MAINNET_DEPLOYER_KEY
    rpc_url=${XLAYER_MAINNET_RPC:-https://rpc.xlayer.tech}
    oklink_url=$OKLINK_API/XLAYER
    explorer_key=${XLAYER_MAINNET_EXPLORER_API_KEY:-}
    [ -z "${CI:-}" ] || fail "mainnet deploys run only on a maintainer machine, never in CI"
    ;;
  *)
    usage
    ;;
esac

[ -n "${!key_name:-}" ] || fail "set $key_name to the deployer key of the $network chain"

actual_chain_id=$(cast chain-id --rpc-url "$rpc_url" 2>/dev/null) || fail "cannot read the chain id from the $network RPC"
[ "$actual_chain_id" = "$chain_id" ] || fail "the $network RPC is chain $actual_chain_id, not chain $chain_id"

forge script "script/$script.s.sol" --rpc-url "$rpc_url" --broadcast

node "$root_dir/tools/deploy/src/cli.ts" "broadcast/$script.s.sol/$chain_id/run-latest.json" deployments

[ "$network" != local ] || exit 0

forge script "script/$script.s.sol" --rpc-url "$rpc_url" --broadcast --resume \
  --verify --verifier sourcify --retries 10 --delay 10

if [ -n "$explorer_key" ]; then
  export VERIFIER_API_KEY=$explorer_key
fi
forge script "script/$script.s.sol" --rpc-url "$rpc_url" --broadcast --resume \
  --verify --verifier oklink --verifier-url "$oklink_url" --retries 10 --delay 15 ||
  echo "deploy: OKLink verification failed; the Sourcify verification above still holds" >&2
