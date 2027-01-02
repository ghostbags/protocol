# Deployments

This page tells you how to deploy and verify the contracts on X Layer, and how the deployments files record the addresses.

| Network | Chain id | Public RPC                              | Deployer key           |
| ------- | -------- | --------------------------------------- | ---------------------- |
| testnet | 1952     | `https://testrpc.xlayer.tech`           | `TESTNET_DEPLOYER_KEY` |
| mainnet | 196      | `https://rpc.xlayer.tech`               | `MAINNET_DEPLOYER_KEY` |
| local   | 31337    | `LOCAL_RPC` (for example an anvil node) | `LOCAL_DEPLOYER_KEY`   |

Each chain has its own deployer key. A deploy script reads only the key of the chain that the RPC reports (`block.chainid`), so a testnet key cannot deploy to mainnet, and a script reverts with `UnsupportedChain` on any other chain.

## Deploy

```sh
vp install
(cd contracts && forge soldeer install)

export TESTNET_DEPLOYER_KEY=...
contracts/deploy.sh testnet DeploySample
```

`Sample` (`contracts/src/Sample.sol` and `DeploySample`) is a tooling sample. It tests the deploy, record and verify steps, and it is not part of the protocol.

`contracts/deploy.sh <local|testnet|mainnet> <DeployScript>` does these steps:

1. It checks that the deployer key of the network is set, and that the RPC reports the chain id of the network.
2. It runs `forge script script/<DeployScript>.s.sol --broadcast`. The script reads its key with `vm.envUint`, so the key is never a command-line argument.
3. It writes one deployments file for each contract that the broadcast made (see below). It reads the receipts in Foundry's broadcast log (`contracts/broadcast/<DeployScript>.s.sol/<chainId>/run-latest.json`), so it records only transactions that are in a block and did not revert.
4. On testnet and mainnet, it verifies each contract on [Sourcify](https://sourcify.dev/), and then tries [OKLink](https://www.oklink.com/), the verifier of the X Layer explorer. Both need no API key. If you set `XLAYER_TESTNET_EXPLORER_API_KEY` or `XLAYER_MAINNET_EXPLORER_API_KEY`, the script sends it to OKLink.

Commit the new or changed files in `contracts/deployments/` in a pull request. Files for the local chain (`contracts/deployments/31337/`) are not committed.

The optional RPC variables `XLAYER_TESTNET_RPC` and `XLAYER_MAINNET_RPC` replace the public RPCs. `.env.example` lists every variable. Never commit a filled `.env` file.

### Verification

- Sourcify verifies every compiler version. Check a contract at `https://repo.sourcify.dev/<chainId>/<address>`, or with the API at `https://sourcify.dev/server/v2/contract/<chainId>/<address>`.
- OKLink verifies contracts that compile with solc 0.8.35 or older. It answers `Fail - Unable to verify` for 0.8.36 and newer (tested on 2027-01-02). The contracts use solc 0.8.39, so today only the Sourcify verification passes. Forge prints `All (1) contracts were verified!` even after the OKLink failure, so read the `Details` line of the OKLink step.
- Wait at least 1 minute after a deploy before you verify on OKLink. The script retries 10 times, 15 seconds apart.
- To verify again without a new deploy: `cd contracts && forge script script/<DeployScript>.s.sol --rpc-url <rpc> --broadcast --resume --verify --verifier sourcify`. With `--resume`, forge sends no new transaction when all transactions of the last run are in a block.

### Testnet from CI

The `Deploy to testnet` workflow (`.github/workflows/deploy-testnet.yml`) runs `contracts/deploy.sh testnet <script>` when a maintainer starts it by hand (`workflow_dispatch`). The job runs in the `testnet` GitHub environment, and it reads the key from the `TESTNET_DEPLOYER_KEY` secret of that environment, only in the deploy step. A maintainer protects the environment (for example with required reviewers and a branch rule), so a branch cannot read the key without that approval. GitHub hides secret values in logs, and the scripts never print the key. The workflow shows the new deployments files in the job summary and uploads them as the `deployments-1952` artifact. Commit them in a pull request.

### Mainnet

A maintainer runs each mainnet deploy on their own machine, with `MAINNET_DEPLOYER_KEY` in the environment: `contracts/deploy.sh mainnet <DeployScript>`. The mainnet key never goes to CI, and `deploy.sh` refuses to deploy to mainnet when the `CI` variable is set.

## Committee keys

`DeployCommitteeVerifier` reads the public keys of the 3 **Verifier nodes** from `contracts/config/committee/<chainId>.json`, checks that each `keyHash` is `keccak256(publicKey)`, and deploys `CommitteeVerifier` with the 3 key hashes. The file has only public keys:

```json
{
  "chainId": 1952,
  "nodes": [{ "node": 1, "publicKey": "0x…", "keyHash": "0x…" }]
}
```

The node operators make the file from the 32-byte ML-DSA-65 seeds of the nodes (`TESTNET_VERIFIER_1_MLDSA_KEY`, `TESTNET_VERIFIER_2_MLDSA_KEY`, `TESTNET_VERIFIER_3_MLDSA_KEY`, or the `MAINNET_` variables). The script prints only the key hashes, never a seed:

```sh
vp run @ghostbags/crypto#committee-keys testnet
contracts/deploy.sh testnet DeployCommitteeVerifier
```

Commit the config file with the deployments file. Anyone can check a stored key with `cast call <CommitteeVerifier> "keyHash(uint8)(bytes32)" <node>`.

## GhostPool

`DeployGhostPool` deploys `FixedPoolSettings` and `GhostPool`. It reads the addresses of `GhostPass` and `CommitteeVerifier` from the deployments files of the chain, so deploy them first. The token list is USDG (asset 1) and USD₮0 (asset 2) on mainnet, and the test token (asset 1) on testnet and on a local chain. The script refuses a token that does not have 6 decimals. The caps and the **Protocol fee** are constants in the script (see [`interfaces.md`](interfaces.md)), so every deploy has them.

The script also reads the public key of the **Screener** from `contracts/config/screener/<chainId>.json` (`{ chainId, publicKey, keyHash }`) and checks that `keyHash` is `keccak256(publicKey)`. The refund delay is 24 hours, and the deployer address gets the **Protocol fee**. Make the file from the 32-byte ML-DSA-65 seed of the **Screener** (`TESTNET_SCREENER_MLDSA_KEY` or `MAINNET_SCREENER_MLDSA_KEY`). The script prints only the key hash. The file for a local chain (31337) uses a public test seed:

```sh
vp run @ghostbags/crypto#screener-key testnet
```

Anyone can check the stored key with `cast call <FixedPoolSettings> "screenerKeyHash()(bytes32)"`.

On testnet and on a local chain, deploy the test token first. `TestToken` is an ERC-20 with 6 decimals (`gbUSD`). Only the deployer can mint it. `DeployTestToken` refuses mainnet.

```sh
contracts/deploy.sh testnet DeployTestToken
contracts/deploy.sh testnet DeployGhostPool
```

Mint test tokens with the deployer key, for example `cast send <TestToken> "mint(address,uint256)" <account> 10000000`.

## GhostDirectory

`DeployGhostDirectory` deploys `GhostDirectory`. It has no constructor arguments, no owner and no settings.

```sh
contracts/deploy.sh testnet DeployGhostDirectory
```

An **Indexer** reads the logs of the directory from the block in its deployments file (`INDEXER_DIRECTORY_FROM_BLOCK`).

## Deployments files

An example of the layout (the real files are in `contracts/deployments/`):

```
contracts/deployments/
  1952/
    Sample.json
    GhostDirectory.json
    GhostPass.json
    GhostPool.json
```

There is one folder for each chain id, and one file for each contract, named `<ContractName>.json`. A file is the last deployment of that contract on that chain:

```json
{
  "contract": "Sample",
  "chainId": 1952,
  "address": "0x15265d93C9362079CAB8E7b153cA32F75E5b9713",
  "transactionHash": "0x0fe127a9e84ccb86b87e14d654a1a8042dc60bf8caacf73622b1b1dc8b3e83dd",
  "blockNumber": 50410923,
  "deployer": "0xd49B620418D774b15A6b7bA86c3802682e6fBDe2"
}
```

| Field             | Value                                                 |
| ----------------- | ----------------------------------------------------- |
| `contract`        | The contract name, the same as the file name          |
| `chainId`         | The chain id, the same as the folder name             |
| `address`         | The contract address, with the EIP-55 checksum        |
| `transactionHash` | The hash of the transaction that created the contract |
| `blockNumber`     | The block of that transaction, as a number            |
| `deployer`        | The account that sent that transaction, EIP-55        |

Explorer links: `https://web3.okx.com/explorer/x-layer-testnet/address/<address>` and `https://web3.okx.com/explorer/x-layer-testnet/tx/<transactionHash>` on testnet, `https://web3.okx.com/explorer/x-layer/...` on mainnet.

`tools/deploy` (`@ghostbags/deploy`) writes the files. You can also run it by hand: `node tools/deploy/src/cli.ts <run-latest.json> contracts/deployments`. It refuses a broadcast log with a missing receipt, a reverted deployment, or 2 deployments of the same contract.

## Add a contract

1. Write `contracts/script/Deploy<Name>.s.sol`. Extend `DeployScript` and put the deployment in a `run()` function with the `broadcastAsDeployer` modifier:

   ```solidity
   contract DeployGhostPass is DeployScript {
       function run() external broadcastAsDeployer returns (GhostPass pass) {
           pass = new GhostPass();
       }
   }
   ```

2. Test the script in `contracts/test/script/` at the contract interface, as `DeploySample.t.sol` does.
3. Deploy on a local node first: `anvil --port <port>`, then `LOCAL_RPC=http://127.0.0.1:<port> LOCAL_DEPLOYER_KEY=<anvil key> contracts/deploy.sh local Deploy<Name>`.
4. Deploy on testnet, and commit `contracts/deployments/1952/<Name>.json`.

Each contract has its own file, so 2 pull requests that deploy different contracts never change the same file. A script that deploys a contract that other contracts need (for example the `CommitteeVerifier` address for `GhostPool`) reads that address from the deployments file of the chain with `vm.readFile` and `vm.parseJsonAddress`.

Caps stay on in every deploy. A deploy script sets each cap from a constant in the script, never from the environment, and no script deploys with a cap turned off.
