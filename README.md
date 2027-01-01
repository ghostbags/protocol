# Ghost Bags protocol

Ghost Bags is post-quantum privacy infrastructure for X Layer: one shared **Pool** for all **Apps**, a small network of services, and an SDK.

This repository holds the contracts, the crypto core, the network services, the SDKs and the examples. It has no frontend code.

## Layout

| Folder               | Contents                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `contracts/`         | Solidity contracts, their tests and deploy scripts (Foundry, Soldeer and Slither)                                                    |
| `packages/crypto/`   | The crypto core (`@ghostbags/crypto`): a wrapper around `@orbinum/crypto` for X Layer, keys, memos, ghost addresses and test vectors |
| `packages/network/`  | The network services (`@ghostbags/network`): verifier node, screener, relayer, indexer and proof archive                             |
| `packages/examples/` | Integration examples with no UI                                                                                                      |
| `sdks/ts/`           | The TypeScript SDK (`@ghostbags/sdk`). `sdks/` has one folder for each language                                                      |
| `tools/lint/`        | The repository lint rules (`ghostbags/no-comments`)                                                                                  |
| `docs/`              | Interface docs and docs for contributors                                                                                             |
| `lib/`               | License and notice files of the libraries that need them                                                                             |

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

cd contracts
forge soldeer install
forge build
forge test
uvx --from slither-analyzer==0.11.6 slither . --config-file slither.config.json
```

CI runs all of these steps on each push and pull request. A pre-commit hook runs `vp staged`.

### Comments

Code has no comments. Make the code say it: use clear names, small functions and tests. Record a decision in the docs, not next to the code.

The `ghostbags/no-comments` lint rule (`tools/lint`) enforces this in `vp check`. The rule is a ratchet: `comments-baseline.json` can allow a number of old comments in a file, but the number can only go down. When you delete comments from a file, lower its entry or remove it. Do not add entries.

Two kinds of comment are not covered: the `SPDX-License-Identifier` line that the Solidity compiler reads, and the version tag after each pinned action SHA in `.github/workflows/`.

### Version pins

Every dependency has an exact version. The prover and the verifier must use the same version of `@orbinum/crypto`, so do not change its version without a change to every package that uses it.

Never put a seed, a private key or a token in code, in logs or in CI output. Deploy keys come from the environment.

## Libraries

| Library                                                                                                                 | Version           | Use                                                                                            | License                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [`@orbinum/crypto`](https://github.com/orbinum/crypto)                                                                  | 0.3.1             | STARK prover and verifier, notes, memos and addresses                                          | Apache-2.0. Its `LICENSE` and `NOTICE` are in [`lib/orbinum-crypto/`](lib/orbinum-crypto/) |
| [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum)                                                | 0.7.1             | ML-DSA-65 keys and signatures                                                                  | MIT                                                                                        |
| [`xlayer-pqc`](https://github.com/okx/xlayer-sdk/tree/31161954c8c279276aecb7c260dc286ca70750cb/pqc/js) (X Layer PQ SDK) | commit `31161954` | Tests only: a reference for ML-DSA-65 keys, signatures and precompile input. It is not on npm. | MIT OR Apache-2.0                                                                          |
| [`forge-std`](https://github.com/foundry-rs/forge-std)                                                                  | 1.18.0 (Soldeer)  | Contract tests                                                                                 | MIT OR Apache-2.0                                                                          |

"Orbinum" and the Orbinum logo are trademarks of Orbinum Technologies SpA.
