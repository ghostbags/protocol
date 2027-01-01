# Ghost Bags protocol

Ghost Bags is post-quantum privacy infrastructure for X Layer: one shared **Pool** for all **Apps**, a small network of services, and an SDK.

This repository holds the contracts, the crypto core, the network services, the SDKs and the examples. It has no frontend code.

## Layout

| Folder | Contents |
|---|---|
| `contracts/` | Solidity contracts, their tests and deploy scripts (Foundry) |
| `crypto/` | The crypto core (`@ghostbags/crypto`): a wrapper around `@orbinum/crypto` for X Layer, keys, memos, ghost addresses and test vectors |
| `network/` | The network services (`@ghostbags/network`): verifier node, screener, relayer, indexer and proof archive |
| `sdks/typescript/` | The TypeScript SDK (`@ghostbags/sdk`) |
| `examples/` | Integration examples with no UI |
| `docs/` | Interface docs and docs for contributors |
| `third-party/` | License and notice files of the libraries that need them |

## Development

You need Node.js 26 (see `.nvmrc`), pnpm 12 and Foundry 1.11.

```sh
git clone --recurse-submodules https://github.com/ghostbags/protocol.git
cd protocol
pnpm install

pnpm typecheck
pnpm build
pnpm test

cd contracts
forge build
forge test
```

If you cloned without `--recurse-submodules`, run `git submodule update --init --recursive` before you use `forge`.

CI runs all of these steps on each push and pull request.

### Version pins

Every dependency has an exact version. The prover and the verifier must use the same version of `@orbinum/crypto`, so do not change its version without a change to every package that uses it.

Never put a seed, a private key or a token in code, in logs or in CI output. Deploy keys come from the environment.

## Libraries

| Library | Version | Use | License |
|---|---|---|---|
| [`@orbinum/crypto`](https://github.com/orbinum/crypto) | 0.3.1 | STARK prover and verifier, notes, memos and addresses | Apache-2.0. Its `LICENSE` and `NOTICE` are in [`third-party/orbinum-crypto/`](third-party/orbinum-crypto/) |
| [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum) | 0.7.1 | ML-DSA-65 keys and signatures | MIT |
| [`xlayer-pqc`](https://github.com/okx/xlayer-sdk/tree/31161954c8c279276aecb7c260dc286ca70750cb/pqc/js) (X Layer PQ SDK) | commit `31161954` | Tests only: a reference for ML-DSA-65 keys, signatures and precompile input. It is not on npm. | MIT OR Apache-2.0 |
| [`forge-std`](https://github.com/foundry-rs/forge-std) | v1.18.0 | Contract tests | MIT OR Apache-2.0 |

"Orbinum" and the Orbinum logo are trademarks of Orbinum Technologies SpA.
