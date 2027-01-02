# @ghostbags/sdk

The TypeScript SDK for Ghost Bags: post-quantum privacy for stablecoins on X Layer.

The SDK has the same structure as [viem](https://viem.sh/): a client, transports and actions. It is ESM with types, and it runs in browsers and in Node.js.

> **Pre-release.** Versions `0.0.x` are for tests on X Layer testnet (chain 1952). They contain the client, the transports and the chains. The actions come in later versions. The API can change in each `0.0.x` version.

## Install

Install an exact version:

```sh
npm install --save-exact @ghostbags/sdk
```

## Entry points

| Import                   | Contents                                                                                |
| ------------------------ | --------------------------------------------------------------------------------------- |
| `@ghostbags/sdk`         | `createGhostClient`, the transports `http`, `custom` and `fallback`, and the errors     |
| `@ghostbags/sdk/actions` | The actions, each one a plain function `action(client, parameters)`, and `ghostActions` |
| `@ghostbags/sdk/chains`  | `xLayer` (chain 196) and `xLayerTestnet` (chain 1952)                                   |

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
- `verifiers`, `indexer` and `archive` connect to the Ghost Bags network services. `fallback([...])` tries the next URL when one fails.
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

The package depends on [`viem`](https://viem.sh/) and [`better-result`](https://github.com/dmmulroy/better-result), each at an exact version.

## Source

The source, the issues and the docs are at [github.com/ghostbags/protocol](https://github.com/ghostbags/protocol) in `sdks/ts`.
