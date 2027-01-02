# @ghostbags/sdk

The TypeScript SDK for Ghost Bags: post-quantum privacy for stablecoins on X Layer.

The SDK has the same structure as [viem](https://viem.sh/): a client, transports and actions. It is ESM with types, and it runs in browsers and in Node.js.

> **Pre-release.** Versions `0.0.x` are for tests on X Layer testnet (chain 1952). They contain the client, the transports, the chains, the App key and the App registration. The other actions come in later versions. The API can change in each `0.0.x` version.

## Install

Install an exact version:

```sh
npm install --save-exact @ghostbags/sdk
```

## Entry points

| Import                   | Contents                                                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `@ghostbags/sdk`         | `createGhostClient`, the transports `http`, `custom` and `fallback`, the App key helpers `deriveAppKey` and `signWithAppKey`, and the errors |
| `@ghostbags/sdk/actions` | The actions, each one a plain function `action(client, parameters)`, and `ghostActions`                                                      |
| `@ghostbags/sdk/chains`  | `xLayer` (chain 196) and `xLayerTestnet` (chain 1952)                                                                                        |

Each action is a separate export. A bundler removes the actions that your app does not import.

## Client

```ts
import { createGhostClient, custom, fallback, http } from "@ghostbags/sdk";
import { ghostActions } from "@ghostbags/sdk/actions";
import { xLayerTestnet } from "@ghostbags/sdk/chains";

const client = createGhostClient({
  chain: xLayerTestnet,
  appId: 7,
  transport: custom(window.okxwallet),
  verifiers: fallback([http(node1), http(node2), http(node3)]),
  indexer: http(indexerUrl),
});

const withMethods = client.extend(ghostActions);
```

- `transport` connects to the chain. `custom(provider)` takes any EIP-1193 wallet. `http(url)` takes an RPC URL.
- `verifiers` and `indexer` connect to the Ghost Bags network services. `fallback([...])` tries the next URL when one fails.
- `now` and `randomBytes` are optional. By default, the client uses the system clock and `crypto.getRandomValues`.
- The client is a plain record. To replace a transport, spread it: `{ ...client, indexer: http(myIndexer) }`.

## Amounts

Amounts are `bigint` values in base units. `parseAmount` reads decimal text, and `formatAmount` writes it. Both use 6 decimals by default, the decimals of the Ghost Bags tokens. Pass the decimals of another token as the second argument.

```ts
import { formatAmount, parseAmount } from "@ghostbags/sdk";

parseAmount("40.5"); // 40500000n
formatAmount(40_500_000n); // "40.5"
parseAmount("1.5", 18); // 1500000000000000000n
```

`parseAmount` accepts only digits with an optional `.` and fraction, for example `"40"` or `"0.5"`. It throws `InvalidAmountTextError` for other text and for more fraction digits than the token has. Both helpers throw `InvalidDecimalsError` when the decimals are not a whole number from 0 to 255.

## Register an App

An **Integrator** registers an **App** and gets a **GhostPass**, a soulbound token with the App ID. The App key comes from the **Bag seed**, so there is no extra secret to back up. Only this key can change the App later. The wallet that sends the registration holds the GhostPass, and it has no other rights.

```ts
import { createGhostClient, custom, deriveAppKey } from "@ghostbags/sdk";
import { prepareRegisterApp, submitRegisterApp } from "@ghostbags/sdk/actions";
import { xLayerTestnet } from "@ghostbags/sdk/chains";

const client = createGhostClient({ chain: xLayerTestnet, transport: custom(window.okxwallet) });

const plan = await prepareRegisterApp(client, {
  appKey: deriveAppKey(bagSeed, 0),
  account: walletAddress,
  name: "My Wallet",
  feeRecipient: walletAddress,
  feeBps: 10,
});
const { appId, transactionHash } = await submitRegisterApp(client, plan);
```

- `deriveAppKey(bagSeed, n)` makes App key number `n` (from 0 to 4294967295) from a 32-byte **Bag seed**. The same seed and `n` always give the same key. Use a new `n` for each App: one App key registers one App.
- `feeBps` is the **App fee** in basis points, from 0 to 30 (0.30%).
- `prepareRegisterApp` signs the registration with the App key and checks that the key has no App yet. It sends no transaction.
- `submitRegisterApp` simulates the call first, then sends it from `account` with the wallet, and returns the App ID when the transaction is in a block.
- `signWithAppKey(appKey, message)` signs any message with ML-DSA-65 and also returns the input for the X Layer ML-DSA-65 precompile.

| Error                          | When                                                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `InvalidBagSeedError`          | The **Bag seed** is not 32 bytes. Field: `length`                                                          |
| `InvalidAppKeyIndexError`      | The key number is not a whole number from 0 to 4294967295. Field: `index`                                  |
| `InvalidAppFeeError`           | `feeBps` is not a whole number from 0 to 30. Fields: `feeBps`, `maxFeeBps`                                 |
| `InvalidAppRegistrationError`  | A field is bad, for example an address. Field: `field`                                                     |
| `AppKeyAlreadyRegisteredError` | This App key already registered an App. Field: `appId`                                                     |
| `ContractNotDeployedError`     | The chain has no `GhostPass`. Fields: `contract`, `chainId`                                                |
| `AppRegistrationRejectedError` | `GhostPass` refuses the call, and no transaction was sent. Field: `reason`, for example `InvalidSignature` |
| `AppRegistrationFailedError`   | The transaction reverted or has no `AppRegistered` event. Field: `transactionHash`                         |
| `WalletRejectedError`          | The wallet rejected the transaction                                                                        |
| `RpcRequestError`              | The chain RPC failed                                                                                       |

## Errors

An action that fails rejects with a Ghost Bags error. Each error is an `Error` subclass with a `_tag` field. `isGhostBagsError` narrows an unknown error, so a `switch` on `_tag` needs no cast.

```ts
import { isGhostBagsError } from "@ghostbags/sdk";

try {
  await someAction(client, parameters);
} catch (error) {
  if (isGhostBagsError(error)) {
    switch (error._tag) {
      case "WalletRejectedError":
        showMessage("You rejected the request in your wallet.");
        break;
      default:
        showMessage(error.message);
    }
  }
}
```

## Dependencies

The package depends on [`viem`](https://viem.sh/), [`better-result`](https://github.com/dmmulroy/better-result), [`@noble/hashes`](https://github.com/paulmillr/noble-hashes), [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum) and [`@orbinum/crypto`](https://github.com/orbinum/crypto), each at an exact version.

## Source

The source, the issues and the docs are at [github.com/ghostbags/protocol](https://github.com/ghostbags/protocol) in `sdks/ts`.
