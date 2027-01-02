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

## Deploy order

`GhostAdmin` holds the settings of the other contracts, so deploy it first:

```sh
contracts/deploy.sh testnet DeployTestToken
contracts/deploy.sh testnet DeployGhostPass
contracts/deploy.sh testnet DeployGhostAdmin
contracts/deploy.sh testnet DeployCommitteeVerifier
contracts/deploy.sh testnet DeployGhostPool
contracts/deploy.sh testnet DeployGhostAccountFactory
```

`DeployTestToken` is only for testnet and local chains, and it refuses mainnet. `TestToken` is an ERC-20 with 6 decimals (`gbUSD`). Only the deployer can mint it, for example `cast send <TestToken> "mint(address,uint256)" <account> 10000000`.

## GhostAdmin

`DeployGhostAdmin` deploys `GhostAdmin` with:

- the **Admin** public key from `contracts/config/admin/<chainId>.json`,
- the 3 **Committee** key hashes from `contracts/config/committee/<chainId>.json`,
- the **Screener** key hash from `contracts/config/screener/<chainId>.json`,
- the recipient of the **Protocol fee** from `contracts/config/fees/<chainId>.json` (`{ chainId, protocolFeeRecipient }`). `GhostAdmin` keeps it for ever, so on mainnet use an address that no deploy key controls, for example a multisig,
- a refund delay of 24 hours,
- the token list: USDG (asset 1) and USD₮0 (asset 2) on mainnet, and the test token (asset 1) on testnet and on a local chain. The script refuses a token that does not have 6 decimals.
- the caps and the **Protocol fee** of [`interfaces.md`](interfaces.md#pool-settings). They are constants in the script, so every deploy has them.

The script checks that each config file is for the chain and that each `keyHash` is `keccak256(publicKey)`. The config files have only public keys. Commit them with the deployments file.

### Admin key

The **Admin** key is an SLH-DSA-SHA2-128s key. Make it on an offline machine. The script writes the 48-byte seed to a secret file that you give (mode 600), writes the public key to `contracts/config/admin/<chainId>.json`, and prints only the public key:

```sh
vp run @ghostbags/crypto#admin-keygen testnet /path/to/secret.env
```

The variable in the secret file is `TESTNET_ADMIN_SLHDSA_KEY` (or `MAINNET_ADMIN_SLHDSA_KEY`). The script refuses a file that already has it. Keep the mainnet seed offline, and never put it in CI.

To sign an action, load the secret file on the offline machine and give the `GhostAdmin` address, an unused nonce and the action. The script prints JSON with `data`, `digest` and `signature`, and never the seed:

```sh
vp run @ghostbags/crypto#admin-sign testnet <GhostAdmin> 1 pause
vp run @ghostbags/crypto#admin-sign testnet <GhostAdmin> 2 setLimits 100000 100000000 5000000000
```

The actions are `pause`, `unpause`, `cancel <actionId>`, `setLimits <minShield> <maxShield> <poolCap>`, `setProtocolFee <bps>`, `setToken <token> <true|false>`, `setCommitteeKeys <keyHash1> <keyHash2> <keyHash3>` and `setScreenerKey <keyHash>`. Any account can send the signed action, for example `cast send <GhostAdmin> "pause(uint256,bytes)" 1 <signature>` or `cast send <GhostAdmin> "schedule(uint8,bytes,uint256,bytes)" 3 <data> 2 <signature>`. After 48 hours, any account can send `execute(uint8,bytes,uint256)` with the same action, data and nonce.

### Committee keys

The node operators make `contracts/config/committee/<chainId>.json` from the 32-byte ML-DSA-65 seeds of the nodes (`TESTNET_VERIFIER_1_MLDSA_KEY`, `TESTNET_VERIFIER_2_MLDSA_KEY`, `TESTNET_VERIFIER_3_MLDSA_KEY`, or the `MAINNET_` variables). The script prints only the key hashes, never a seed:

```sh
vp run @ghostbags/crypto#committee-keys testnet
```

```json
{
  "chainId": 1952,
  "nodes": [{ "node": 1, "publicKey": "0x…", "keyHash": "0x…" }]
}
```

### Screener key

The **Screener** operator makes `contracts/config/screener/<chainId>.json` (`{ chainId, publicKey, keyHash }`) from the 32-byte ML-DSA-65 seed in `TESTNET_SCREENER_MLDSA_KEY` (or `MAINNET_SCREENER_MLDSA_KEY`). The script prints only the key hash:

```sh
vp run @ghostbags/crypto#screener-key testnet
```

The **Screener** file for a local chain (31337) uses a public test seed. The repo has no admin, committee or fees file for 31337, so `contracts/deploy.sh local DeployGhostAdmin` reverts until you add them.

## CommitteeVerifier and GhostPool

`DeployCommitteeVerifier` deploys a `CommitteeVerifier` that reads the **Committee** key hashes from the `GhostAdmin` of the chain. Anyone can check a key with `cast call <CommitteeVerifier> "keyHash(uint8)(bytes32)" <node>`.

`DeployGhostPool` deploys `GhostPool` with the `GhostAdmin` as its settings. It reads the addresses of `GhostAdmin`, `GhostPass` and `CommitteeVerifier` from the deployments files of the chain, so deploy them first. `GhostPool` keeps the `GhostPass` address for ever, so a new `GhostPass` needs a new `GhostPool` too. A new `GhostPass` starts again at App ID 1, so each **App** registers again.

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
