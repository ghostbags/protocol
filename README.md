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
| `tools/lint/`        | The repository lint rules (`ghostbags/no-comments`, `no-class`, `no-throw` and `no-try`)                                             |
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

### Functional TypeScript

TypeScript code is a functional core inside an imperative shell. [`better-result`](https://github.com/dmmulroy/better-result) is the only functional library. Do not add fp-ts, Effect or ramda.

1. **Immutable data.** Use `readonly` fields and `ReadonlyArray<T>`. Return new values with spread, `.map`, `.filter` and `.toSorted`. A local `let` or loop is fine if its state stays inside the function.
2. **Errors are values.** A function that can fail returns `Result<T, E>` or `Promise<Result<T, E>>`. `E` is a union of `TaggedError` classes. Wrap a throwing API in `Result.try` or `Result.tryPromise` where you call it. A broken invariant calls `panic`.
3. **Functional core, imperative shell.** Core code has no I/O and does not read the clock, randomness or `process.env`. It gets effects as one `deps` record. The shell reads the world, calls the core and writes the result.
4. **Impossible states are unrepresentable.** Model exclusive states as a discriminated union, and check that each `switch` is exhaustive.
5. **Flat composition.** Chain small named functions with `.map`, `.mapError`, `.andThen` and `.match`. Use `Result.gen` for 3 or more fallible steps. Return early instead of nesting.
6. **Narrow types by evidence.** Use type guards and parsers that return `Result`. Do not use `as` casts or `!`.
7. **Plain functions and records.** A `class` only declares a `TaggedError`.

`vp check` enforces rules 1, 2, 4, 6 and 7 with the `ghostbags/*` rules in `tools/lint` and the oxlint rules in `vite.config.ts`. It also keeps the clock, randomness and `process` out of `packages/crypto/src` and `sdks/ts/src`, except in `sdks/ts/src/shell`. Review checks rule 5 and the rest of rule 3. Turn a rule off for a folder in a `vite.config.ts` override, never with a disable comment.

The SDK follows the same rules, so integrators can compose it with plain functions:

- It exports plain functions and readonly data. A **Bag** is data, not an object with methods.
- Each function that does I/O takes its effects as the first argument, a `Network` record, and its input as one readonly record. `connect` builds a `Network`. A caller can replace any effect with a spread, for example `{ ...network, fetchNotes }`.
- An action that spends funds has 2 steps. `prepare*` reads the chain and returns a plan with every fee and **Merge**. `submit*` takes that plan and returns when the action is in a block. The app shows the plan to the user between the 2 steps.
- The SDK keeps no hidden state. `scanBag` returns a new bag state, and the caller passes it to the next call.
- Each public function returns a `Result` with exported `TaggedError` classes, and no public function throws.
- Integrators need no `yield`, no generator and no import from `better-result`. They use plain `await`, then `if (result.isErr()) return`, `.map`, `.match` or a `switch` on `error._tag`. Every public function takes plain values, not `Result` values. The examples in `packages/examples` show only this style, and a lint rule stops them from importing `better-result`.

### Version pins

Every dependency has an exact version. The prover and the verifier must use the same version of `@orbinum/crypto`, so do not change its version without a change to every package that uses it.

Never put a seed, a private key or a token in code, in logs or in CI output. Deploy keys come from the environment.

## Libraries

| Library                                                                                                                 | Version           | Use                                                                                            | License                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [`@orbinum/crypto`](https://github.com/orbinum/crypto)                                                                  | 0.3.1             | STARK prover and verifier, notes, memos and addresses                                          | Apache-2.0. Its `LICENSE` and `NOTICE` are in [`lib/orbinum-crypto/`](lib/orbinum-crypto/) |
| [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum)                                                | 0.7.1             | ML-DSA-65 keys and signatures                                                                  | MIT                                                                                        |
| [`xlayer-pqc`](https://github.com/okx/xlayer-sdk/tree/31161954c8c279276aecb7c260dc286ca70750cb/pqc/js) (X Layer PQ SDK) | commit `31161954` | Tests only: a reference for ML-DSA-65 keys, signatures and precompile input. It is not on npm. | MIT OR Apache-2.0                                                                          |
| [`better-result`](https://github.com/dmmulroy/better-result)                                                            | 3.0.1             | `Result` values and tagged errors in the TypeScript packages                                   | MIT                                                                                        |
| [`forge-std`](https://github.com/foundry-rs/forge-std)                                                                  | 1.18.0 (Soldeer)  | Contract tests                                                                                 | MIT OR Apache-2.0                                                                          |

"Orbinum" and the Orbinum logo are trademarks of Orbinum Technologies SpA.
