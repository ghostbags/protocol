# @ghostbags/e2e

End-to-end tests of the whole Ghost Bags stack. The tests use only the public API of `@ghostbags/sdk` for the user steps (shield, send, unshield, **Refund**, View key, App changes), against real contracts, real **Verifier nodes**, a **Relayer**, a **Screener**, an **Indexer** and a proof archive. The test package is private: it is not published.

One check steps outside the public API on purpose: the View key step reads the **Bag** values from the View key with `decodeViewKey` of `@ghostbags/crypto`, to show that a **Bag** made from these values cannot spend. A test setup step that needs the chain directly (deploys, minting, the chain time) uses viem.

## What the suite checks

`e2e/whole-stack.e2e.ts` runs these steps in order, on one **Pool**:

1. Two **Apps** register (**App fee** 10 and 20 basis points). Two **Bags** (Alice with App 1, Bob with App 2) publish their **Key bundles** and shield 1,000,000 base units each. Each **Shield** becomes a **Note**, each **Bag balance** is the net amount, and each App earns its fee.
2. Alice pays Bob, Bob pays Alice, and Alice pays Bob again. The first payment in each direction has a handshake memo, the next payment a tagged memo. Both **Bags** find the payments, and the balances include the **Network fee** of each send.
3. Verifier node 2 stops. A send that goes to node 2 first lands through the next node, with the same proof.
4. A third **Bag** shields 3 **Notes** that are each too small, and unshields 600,000 to a new address after 2 **Merges**. The recipient gets the amount minus the **Protocol fee** and the **App fee**.
5. Alice exports a **View key**. It lists every **Note** that Alice knew at the export, with its spent status, and the notes that Alice sent. A payment from a new **Bag** after the export opens a new channel, and the **View key** does not show it. A **Shield** after the export shows with the spent status `unknown`. A **Bag** made from the values of the **View key** cannot prepare a send or an **Unshield**.
6. The **Screener** rejects a **Shield** from an address on its sanctions list, and the depositor gets a **Refund** at once. With the **Screener** stopped, a **Shield** waits: a **Refund** before the refund delay reverts with `RefundNotAvailable`, and after the delay it works.
7. App 1 increases its fee to 30 basis points. For 24 hours, the App and a new **Shield** plan still use 10. After 24 hours (only on a local chain, which can move its clock), they use 30.

The suite writes each transaction of the run, with its explorer link, to `.vitest/<network>-transactions.json`.

## Local chain

```sh
ANVIL_PORT=8547 E2E_SERVICE_PORT=8600 vp run @ghostbags/e2e#test:local
```

The task builds the contracts with Foundry, starts anvil on `ANVIL_PORT` and puts the test precompile stub at the ML-DSA-65 address. It deploys `TestToken`, `GhostPass`, `GhostDirectory`, `GhostAdmin` (pool settings, **Committee** keys and **Screener** key, refund delay 24 hours), `CommitteeVerifier` and `GhostPool`. Then it starts the services on 7 ports from `E2E_SERVICE_PORT`: verifier nodes 1 to 3, the relayer, the screener, the indexer and the proof archive. The stub accepts a signature only after the test checks it with the real ML-DSA-65 code, so the contracts check real signatures. The test keys are public test values. CI runs this task on each push and pull request.

## Testnet

```sh
E2E_SERVICE_PORT=8600 vp run @ghostbags/e2e#test:testnet
```

The testnet run deploys its own `FixedPoolSettings` (refund delay 60 seconds, so the refund step needs no 24-hour wait) and `GhostPool` on X Layer testnet. It uses the testnet `TestToken`, `GhostPass`, `GhostDirectory` and `CommitteeVerifier` from `contracts/deployments/1952/`, and it runs all the services on this machine against the testnet RPC. The indexer reads `GhostDirectory` from the block of the run **Pool**, so it serves the **Key bundles** of this run. Each test account is a new key that the deployer funds with 0.0005 OKB. At the end, the run sends the OKB that is left back to the deployer. The run stops before it deploys if the deployer balance would go under 0.05 OKB.

| Variable                             | Value                                                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `E2E_SERVICE_PORT`                   | The first of 7 free ports for the local services                                                 |
| `TESTNET_DEPLOYER_KEY`               | Deploys the run **Pool**, mints test tokens and funds the test accounts                          |
| `TESTNET_RELAYER_KEY`                | The **Relayer** account                                                                          |
| `TESTNET_VERIFIER_{1,2,3}_MLDSA_KEY` | The 32-byte ML-DSA-65 seeds of the testnet **Committee** (their keys are in `CommitteeVerifier`) |
| `TESTNET_SCREENER_MLDSA_KEY`         | The 32-byte ML-DSA-65 seed of the testnet **Screener**                                           |
| `XLAYER_TESTNET_RPC`                 | Optional. Default `https://testrpc.xlayer.tech`                                                  |
| `E2E_REFUND_DELAY`                   | Optional. The refund delay of the run **Pool** in seconds, default 60                            |

Only one run may use the deployer and relayer keys at a time. In CI, the "End-to-end tests on testnet" workflow runs only when a maintainer starts it. It shares its concurrency group with the testnet deploy workflow, because both send with the deployer key. The job runs in the protected `testnet` GitHub environment and reads the 6 keys from the secrets of that environment, so a branch cannot read them without the approval that the environment asks for.

## Mainnet

The mainnet run spends real funds, so it refuses to start unless a maintainer enables it on their own machine:

- It refuses to run in CI (`CI` is set).
- It refuses to run unless `MAINNET_E2E_KEY` is the key of a test account with small funds.
- It refuses to run while the SDK has no `GhostPool` on X Layer (chain 196).

```sh
MAINNET_E2E_KEY=0x… MAINNET_E2E_TOKEN=0x… \
MAINNET_E2E_INDEXER_URL=https://… MAINNET_E2E_VERIFIER_URLS=https://…,https://…,https://… \
vp run @ghostbags/e2e#test:mainnet
```

It deploys nothing and starts no services: it uses the **Pool** of the SDK chain and the services of their operators. The test account pays for all steps, so it needs OKB and at least 3,750,000 base units of `MAINNET_E2E_TOKEN`. It uses no **App**, and it skips the steps that need control of the chain clock, the nodes or the **Screener** (node failover, refunds and the fee increase). `XLAYER_MAINNET_RPC` is optional (default `https://rpc.xlayer.tech`).

## Unit tests

`vp run @ghostbags/e2e#test` runs the unit tests of the settings (`test/`). They need no chain.
