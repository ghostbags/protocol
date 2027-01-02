# Ghost Bags protocol

Ghost Bags is post-quantum privacy infrastructure for X Layer: one shared **Pool** for all **Apps**, a small network of services, and an SDK.

This repository holds the contracts, the crypto core, the network services, the SDKs and the examples. It has no frontend code.

## Layout

| Folder               | Contents                                                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `contracts/`         | Solidity contracts, their tests and deploy scripts (Foundry, Soldeer and Slither)                                                                                        |
| `packages/crypto/`   | The crypto core (`@ghostbags/crypto`): a wrapper around `@orbinum/crypto` for X Layer, keys, memos, ghost addresses and test vectors                                     |
| `packages/network/`  | The network services (`@ghostbags/network`): verifier node, screener, relayer, indexer and proof archive                                                                 |
| `packages/examples/` | Integration examples with no UI                                                                                                                                          |
| `packages/e2e/`      | End-to-end tests of the whole stack through the public SDK, on a local chain, on testnet or on mainnet. See [`packages/e2e/README.md`](packages/e2e/README.md)           |
| `sdks/ts/`           | The TypeScript SDK (`@ghostbags/sdk`). `sdks/` has one folder for each language                                                                                          |
| `tools/lint/`        | The repository lint rules (`ghostbags/no-comments`, `no-class`, `no-throw` and `no-try`)                                                                                 |
| `tools/deploy/`      | Writes the deployments files in `contracts/deployments/` from Foundry broadcast logs. See [`docs/deployments.md`](docs/deployments.md)                                   |
| `tools/reverify/`    | Commands that check the **Committee** from public data: re-verify a proof, check signatures, recompute roots. See [`tools/reverify/README.md`](tools/reverify/README.md) |
| `vectors/`           | Shared JSON test vectors that the contracts, the crypto core and the SDKs read. See [`docs/test-vectors.md`](docs/test-vectors.md)                                       |
| `docs/`              | Interface docs and docs for contributors                                                                                                                                 |
| `lib/`               | License and notice files of the libraries that need them                                                                                                                 |

## Development

You need these tools:

- [Vite+](https://viteplus.dev/) (`vp`) 1.10. It manages Node.js (see `.node-version`) and pnpm, and it runs the checks, tests and builds of the TypeScript packages.
- [Foundry](https://getfoundry.sh/) 1.11. Its built-in [Soldeer](https://soldeer.xyz/) installs the Solidity dependencies.
- [uv](https://docs.astral.sh/uv/), to run [Slither](https://github.com/crytic/slither).

```sh
git clone https://github.com/ghostbags/protocol.git
cd protocol
vp install

vp check          # format, lint and type checks
vp run -r test
vp run -r build
vp run @ghostbags/sdk#test:package   # pack the SDK and import the tarball in Node.js and a browser bundle
ANVIL_PORT=8545 vp run @ghostbags/network#test:chain   # network tests on a local anvil chain (needs Foundry)
LOCAL_RPC=http://127.0.0.1:8546 vp run @ghostbags/sdk#test:chain   # SDK tests on a running anvil node
ANVIL_PORT=8547 E2E_SERVICE_PORT=8600 vp run @ghostbags/e2e#test:local   # end-to-end tests on a local chain
docker build -f packages/network/Dockerfile -t network:local .      # the network image (see packages/network/README.md)

cd contracts
forge soldeer install
forge build
forge test
uvx --from slither-analyzer==0.11.6 slither . --config-file slither.config.json
```

CI runs all of these steps on each push to `main`. On a pull request, it runs only the jobs for the files that the pull request changes: format, lint and types for any change except Solidity, the TypeScript tests for package, lockfile and workspace changes, the Foundry jobs for `contracts/`, Slither for the contract sources, and the local chain and end-to-end job for code and contract changes (`.github/scripts/changed-areas.sh` has the rules). A change to `ci.yml` or to that script runs every job. A pre-commit hook runs `vp staged`. The end-to-end tests on testnet run only when a maintainer starts the "End-to-end tests on testnet" workflow by hand.

`contracts/slither.config.json` turns off the Slither `timestamp` detector. The contracts use `block.timestamp` only for waits of hours or more, such as the refund delay of a queued **Shield**. A block producer can move the time by a few seconds, and that does not change such a wait in a useful way.

Slither reads `contracts/slither.db.json`, which hides one finding: `arbitrary-send-eth` in `GhostAccount.execute`. A **GhostAccount** sends OKB to the address that its ML-DSA-65 key signs, and Slither does not see a signature check as access control. The finding ID includes the line numbers, so a change to `GhostAccount.execute` shows the finding again. Check it again, then update the file with `slither . --config-file slither.config.json --triage-mode`.

To deploy and verify contracts on X Layer testnet or mainnet, see [`docs/deployments.md`](docs/deployments.md). The addresses are in `contracts/deployments/<chainId>/<Contract>.json`.

To shield, send and unshield on X Layer testnet with the SDK from a script, see [`packages/examples/README.md`](packages/examples/README.md).

To check the **Committee** yourself (re-verify a proof, check the signatures of a result with the ML-DSA-65 precompile, recompute the roots and shield commitments), see [`tools/reverify/README.md`](tools/reverify/README.md).

A maintainer publishes `@ghostbags/sdk` to npm by hand with `./sdks/ts/scripts/publish.sh`. CI never publishes. See [`docs/publishing.md`](docs/publishing.md).

### Comments

Code has no comments. Make the code say it: use clear names, small functions and tests. Record a decision in the docs, not next to the code.

The `ghostbags/no-comments` lint rule (`tools/lint`) enforces this in `vp check`. The rule is a ratchet: `comments-baseline.json` can allow a number of old comments in a file, but the number can only go down. When you delete comments from a file, lower its entry or remove it. Do not add entries.

Two kinds of comment are not covered: the `SPDX-License-Identifier` line that the Solidity compiler reads, and the version tag after each pinned action SHA in `.github/workflows/`.

### Functional TypeScript

TypeScript code is a functional core inside an imperative shell. [`better-result`](https://github.com/dmmulroy/better-result) is the only functional library. Do not add fp-ts, Effect or ramda.

1. **Immutable data.** Use `readonly` fields and `ReadonlyArray<T>`. Return new values with spread, `.map`, `.filter` and `.toSorted`. A local `let` or loop is fine if its state stays inside the function.
2. **Errors are values.** A function that can fail returns `Result<T, E>` or `Promise<Result<T, E>>`. `E` is a union of `TaggedError` classes. Wrap a throwing API in `Result.try` or `Result.tryPromise` where you call it. A broken invariant calls `panic`.
3. **Functional core, imperative shell.** Core code has no I/O and does not read the clock, randomness or `process.env`. It gets effects as one `deps` record. The shell reads the world, calls the core and writes the result.
4. **Impossible states are unrepresentable.** Model exclusive states as a discriminated union, and check that each `switch` is exhaustive.
5. **Flat composition.** Chain small named functions with `.map`, `.mapError`, `.andThen` and `.match`. Use `Result.gen` for 3 or more fallible steps. Return early instead of nesting.
6. **Narrow types by evidence.** Use type guards and parsers that return `Result`. Do not use `as` casts or `!`.
7. **Plain functions and records.** A `class` only declares a `TaggedError`.

`vp check` enforces rules 1, 2, 4, 6 and 7 with the `ghostbags/*` rules in `tools/lint` and the oxlint rules in `vite.config.ts`. It also keeps the clock, randomness and `process` out of `packages/crypto/src`, `sdks/ts/src`, `tools/deploy/src` and `tools/reverify/src`, except in `sdks/ts/src/shell`, `tools/deploy/src/cli.ts` and `tools/reverify/src/shell`. Review checks rule 5 and the rest of rule 3. Turn a rule off for a folder or a file in a `vite.config.ts` override, never with a disable comment. `typescript/prefer-readonly-parameter-types` is off for the chain senders of the relayer and the screener (`packages/network/src/relayer/send.ts` and `packages/network/src/screener/send.ts`), because their deps hold a viem `LocalAccount`. viem builds that type with a mapped type that has mutable nested fields, so the `allow` list cannot name it and `Readonly<LocalAccount>` does not satisfy the rule.

`vp check` uses [`@cloudflare/oxlint-config`](https://github.com/cloudflare/oxlint-config) (Apache-2.0) as its base rule set. It checks promise handling, type-only imports and unsafe `any` values. The `ghostbags/*` rules and the rules above are added on top of it. The preset is a development tool only:

- Only the repository root has it, as a dev dependency. No published package depends on it. The runtime dependencies of `@ghostbags/sdk` are `better-result`, `viem`, `@noble/ciphers`, `@noble/hashes`, `@noble/post-quantum`, `@orbinum/crypto`, `@scure/base` and `@scure/bip39`.
- It adds no runtime code, platform or service. Its globals are the browser, Node.js and ES2024 globals, so code can run anywhere that JavaScript runs.
- A fork can remove it or use a different preset, and the packages still build and work.

The SDK has the same structure as [viem](https://viem.sh/): a client, transports and actions. Integrators need no framework and no functional library. They use plain `await` and `try`/`catch`.

```ts
import { createGhostClient, custom, fallback, http, isGhostBagsError } from "@ghostbags/sdk";
import { prepareSend, submitSend } from "@ghostbags/sdk/actions";
import { xLayerTestnet } from "@ghostbags/sdk/chains";

const client = createGhostClient({
  chain: xLayerTestnet,
  appId: 7,
  transport: custom(window.okxwallet),
  verifiers: fallback([http(node1), http(node2), http(node3)]),
  indexer: http(indexerUrl),
});

try {
  const plan = await prepareSend(client, { bag, state, to, token, amount });
  const { transactionHash } = await submitSend(client, plan);
} catch (error) {
  if (isGhostBagsError(error) && error._tag === "InsufficientBalanceError") {
    showNeed(error.required, error.available);
  }
}
```

- **Client:** `createGhostClient` returns a plain record with the chain, the app ID and the transports. `transport` is any EIP-1193 wallet (`custom`) or an RPC URL (`http`). `verifiers` and `indexer` are transports for the network services. `fallback` tries the next one if one fails.
- **Actions:** plain functions from `@ghostbags/sdk/actions`, called as `action(client, parameters)`. Bundlers remove the actions that an app does not import. `client.extend(ghostActions)` adds them as methods, so `client.prepareSend(parameters)` also works.
- **Chains:** `@ghostbags/sdk/chains` exports `xLayer` and `xLayerTestnet`. Each chain holds the addresses of the Ghost Bags contracts that are deployed on it. `xLayer` has none until the mainnet deploy.
- **Data:** a **Bag** and its state are readonly data with no methods. `openBag(seed)` is a pure helper that needs no client. Amounts are `bigint` values in base units, and the pure helpers `parseAmount` and `formatAmount` convert them to and from decimal text. `scanBag` returns a new bag state, and the caller passes it to the next call. The SDK keeps no hidden state.
- **Prepare, then submit:** an action that spends funds has 2 steps. `prepare*` returns a plan with every fee and **Merge**. `submit*` takes the plan and returns when the action is in a block. The app shows the plan to the user between the 2 steps.
- **Errors:** an action that fails rejects with a `TaggedError`, which is an `Error` subclass. `isGhostBagsError(error)` narrows it, so `switch (error._tag)` needs no cast. Each action also exports its error union, for example `PrepareSendErrorType`. The SDK wraps wallet and RPC failures in its own errors, so every rejection is a Ghost Bags error.
- **Inside the SDK:** code follows the rules above and returns `Result` values. Only `sdks/ts/src/shell/throw-on-error.ts` turns an error `Result` into a rejection, and it is the only file where `ghostbags/no-throw` is off. viem does the RPC calls, the ABI encoding and the wallet connection.
- **Examples:** `packages/examples` is written like integrator code. It can use `try`/`catch`, and a lint rule stops it from importing `better-result`.

### Version pins

Every dependency has an exact version. The prover and the verifier must use the same version of `@orbinum/crypto`, so do not change its version without a change to every package that uses it.

Never put a seed, a private key or a token in code, in logs or in CI output. Deploy keys come from the environment, with one key for each chain (`TESTNET_DEPLOYER_KEY`, `MAINNET_DEPLOYER_KEY`). `.env.example` lists the variables.

## Libraries

| Library                                                                                                                 | Version           | Use                                                                                                                                                                          | License                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [`@orbinum/crypto`](https://github.com/orbinum/crypto)                                                                  | 0.3.1             | STARK prover and verifier, notes, memos and addresses                                                                                                                        | Apache-2.0. Its `LICENSE` and `NOTICE` are in [`lib/orbinum-crypto/`](lib/orbinum-crypto/) |
| [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum)                                                | 0.7.1             | ML-DSA-65 keys and signatures (crypto core and Verifier node)                                                                                                                | MIT                                                                                        |
| [`xlayer-pqc`](https://github.com/okx/xlayer-sdk/tree/31161954c8c279276aecb7c260dc286ca70750cb/pqc/js) (X Layer PQ SDK) | commit `31161954` | Tests only: a reference for ML-DSA-65 keys, signatures and precompile input. It is not on npm.                                                                               | MIT OR Apache-2.0                                                                          |
| [`@noble/hashes`](https://github.com/paulmillr/noble-hashes)                                                            | 2.4.0             | HKDF-SHA-512 for the App key seed in `@ghostbags/crypto` and the SDK; Argon2id for the encrypted seed store; SHA3-256 of **Key bundles**                                     | MIT                                                                                        |
| [`@noble/ciphers`](https://github.com/paulmillr/noble-ciphers)                                                          | 2.4.0             | XChaCha20-Poly1305 for the encrypted seed store                                                                                                                              | MIT                                                                                        |
| [`@scure/bip39`](https://github.com/paulmillr/scure-bip39)                                                              | 2.4.0             | The 24-word backup of a **Bag seed** (BIP-39, English word list)                                                                                                             | MIT                                                                                        |
| [`@scure/base`](https://github.com/paulmillr/scure-base)                                                                | 2.4.0             | bech32m for **Ghost addresses** (`gb1…`) and the library form (`orbpq1…`)                                                                                                    | MIT                                                                                        |
| [`better-result`](https://github.com/dmmulroy/better-result)                                                            | 3.0.1             | `Result` values and tagged errors in the TypeScript packages                                                                                                                 | MIT                                                                                        |
| [`hono`](https://hono.dev/)                                                                                             | 5.0.7             | HTTP routes of the network services                                                                                                                                          | MIT                                                                                        |
| [`@hono/node-server`](https://github.com/honojs/node-server)                                                            | 2.2.0             | Runs the Hono apps of the network services on Node.js                                                                                                                        | MIT                                                                                        |
| [`aws4fetch`](https://github.com/mhart/aws4fetch)                                                                       | 1.0.20            | AWS Signature Version 4 for the S3-compatible copies of the **Proof archive**                                                                                                | MIT                                                                                        |
| [`viem`](https://viem.sh/)                                                                                              | 2.58.19           | RPC calls, ABI encoding, wallet connection and chain definitions in the SDK; Keccak-256 in `@ghostbags/crypto`; addresses in `tools/deploy`; chain reads in `tools/reverify` | MIT                                                                                        |
| [`forge-std`](https://github.com/foundry-rs/forge-std)                                                                  | 1.18.0 (Soldeer)  | Contract tests                                                                                                                                                               | MIT OR Apache-2.0                                                                          |

"Orbinum" and the Orbinum logo are trademarks of Orbinum Technologies SpA.
