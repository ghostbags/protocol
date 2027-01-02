# Working on the TypeScript SDK

Read the SDK rules in the repository README first. This file tells you where the code goes.

## Layout

| Path                           | Contents                                                                                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `src/index.ts`                 | The `@ghostbags/sdk` entry point: the client, the transports, the errors and their types                      |
| `src/actions/index.ts`         | The `@ghostbags/sdk/actions` entry point                                                                      |
| `src/actions/<action-name>.ts` | One action, for example `src/actions/prepare-send.ts`                                                         |
| `src/actions/ghost-actions.ts` | `ghostActions`, which `client.extend(ghostActions)` uses to add every action as a method                      |
| `src/chains/index.ts`          | The `@ghostbags/sdk/chains` entry point                                                                       |
| `src/chains/<chain-name>.ts`   | One chain, with its RPC URL, explorer and contract addresses                                                  |
| `src/amounts/`                 | `parseAmount` and `formatAmount`, which convert decimal text and base units                                   |
| `src/bag/<helper-name>.ts`     | One pure Bag helper, for example `src/bag/open-bag.ts`, and the seed storage adapter type                     |
| `src/client/`                  | `createGhostClient` and the client types                                                                      |
| `src/contracts/`               | The ABIs, the contract addresses of a chain and the revert reason of a contract call                          |
| `src/pool/`                    | Chain reads of the **Pool** that more than one action can use, for example the spent nullifiers               |
| `src/prover/`                  | `localProver`, `workerProver`, the prover worker messages, and the `@ghostbags/sdk/prover-worker` entry point |
| `src/transports/`              | `http`, `custom`, `fallback`, and the adapter to viem transports                                              |
| `src/errors/<error-name>.ts`   | One Ghost Bags error class                                                                                    |
| `src/errors/registry.ts`       | Every Ghost Bags error class. `isGhostBagsError` accepts only the classes in this list                        |
| `src/memos/`                   | The memo planner of a send and the one rule for the message numbers of the self channel                       |
| `src/scan/`                    | The note scan of `scanBag` and `scanViewKey`: it opens the memos of a page of notes and adds them to a state  |
| `src/view/`                    | The **View key** helper `exportViewKey` and the View state types                                              |
| `src/send/`                    | The parts of a send: the Merkle paths, the memos of the receiver, the submit of a ready plan and the Merges   |
| `src/services/`                | Requests to the Ghost Bags network services, with `fallback` to the next URL                                  |
| `src/shell/`                   | Code that reads the clock, randomness or globals, and `loadCrypto`. `throw-on-error.ts` is the only `throw`   |
| `test/`                        | Tests of the source (`vp run test`)                                                                           |
| `package-test/`                | Tests of the packed tarball (`vp run test:package`). See `docs/publishing.md`                                 |
| `chain-test/`                  | Tests against a local anvil node with the contracts and the precompile stub (`vp run test:chain`)             |

## Add an action

1. Make `src/actions/<action-name>.ts`. Write the inner function that returns `Promise<Result<T, E>>`, and export the public action as that function through `throwOnError` from `src/shell/throw-on-error.ts`. Export `<ActionName>Parameters`, `<ActionName>ReturnType` and `<ActionName>ErrorType`.
2. Add 1 line to `src/actions/index.ts`, in alphabetical order by file name.
3. Add 1 method to `ghostActions` in `src/actions/ghost-actions.ts`, in alphabetical order. A test fails if an action in `@ghostbags/sdk/actions` is not in `ghostActions`.
4. Write a test in `test/<action-name>.test.ts` that calls the action with a fake client.

## Add an error

1. Make `src/errors/<error-name>.ts` with one `class <Name>Error extends TaggedError("<Name>Error")<{ ... }> {}`.
2. Add it to `src/errors/registry.ts` and export it from `src/index.ts`, each in alphabetical order.

An error class that `@ghostbags/crypto` defines (for example `InvalidMnemonicError`) gets a file `src/errors/<error-name>.ts` with only `export { <Name>Error } from "@ghostbags/crypto";`. Add it to `src/errors/registry.ts` and `src/index.ts` like any other error.

## Add a Bag helper

A Bag helper takes only data and needs no client. Make `src/bag/<helper-name>.ts`, and export it from `src/index.ts`. A helper that can fail is its inner function through `throwOnErrorSync` (sync) or `throwOnError` (async), and it exports `<HelperName>ErrorType`.

Put each new item on its own line in alphabetical order. Then 2 pull requests that add different items change different lines, and git can merge them.

## Add a contract address

Add the address to `contracts` in `src/chains/<chain-name>.ts`, with the block in which the contract was deployed as `blockCreated`.

## Test on a local chain

The tests in `chain-test/` deploy the contracts from `contracts/out` on an anvil node and put the precompile stub at the ML-DSA-65 address. Each test adds the precompile input of the signatures that it makes to the stub. `test:chain` is a task in `vite.config.ts` with `cache: false`, so `vp run` always runs it and passes `LOCAL_RPC` to it.

```sh
(cd contracts && forge build)
anvil --port 8545 &
LOCAL_RPC=http://127.0.0.1:8545 vp run @ghostbags/sdk#test:chain
```
