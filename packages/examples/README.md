# Ghost Bags examples

Scripts that use `@ghostbags/sdk` on X Layer testnet (chain 1952), with no UI. Copy them into your own app.

| Script            | What it does                                                                                                                                                |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/open-bag.ts` | Opens the **Bag** of the seed file, or makes a new **Bag** and saves its seed encrypted. Then it registers the **Key bundle**, so other **Bags** can pay it |
| `src/shield.ts`   | Shields tokens from the wallet into the **Bag**, and waits until the **Screener** approves the **Shield** and the **Note** is in the **Bag**                |
| `src/send.ts`     | Makes a **Private send** from the **Bag** to a **Ghost address**, and waits until it is in a block                                                          |
| `src/unshield.ts` | Unshields tokens from the **Bag** to a public address. The recipient needs no gas                                                                           |
| `src/view-key.ts` | Exports the **View key** of the **Bag**, and lists the **Notes** that an auditor sees with it, received and sent                                            |
| `src/config.ts`   | Reads the settings below, loads the WASM module in Node.js and keeps the seed file                                                                          |

Each example has less than 50 lines. The shared `src/config.ts` has 125 more lines: it reads the settings, loads the WASM module of `@orbinum/crypto` from `node_modules` (in a browser, the bundler does this), keeps the encrypted seed file and waits for a balance. An app needs the same setup once. Each example imports only `@ghostbags/sdk` and Node.js modules, and it uses plain `await` and `try`/`catch` with `isGhostBagsError`. When an action fails, the script writes the `_tag` and the message of the error and stops with exit code 1.

## Settings

The scripts read their settings from the environment. Copy [`.env.example`](.env.example) to `.env` in this folder and fill it in. git ignores `.env`, and `*.seed` files in this folder. Never commit a key or a seed.

| Variable                    | Used by                                              | Value                                                                                                                                             |
| --------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GHOSTBAGS_WALLET_KEY`      | `open-bag.ts`, `shield.ts`                           | The private key of a test wallet, as `0x` and 64 hex digits. It needs OKB for gas, and test tokens for `shield.ts`. Use a new key, only for tests |
| `GHOSTBAGS_BAG_PASSWORD`    | all                                                  | The password that encrypts the **Bag seed** in the seed file                                                                                      |
| `GHOSTBAGS_BAG_FILE`        | all                                                  | The seed file. The default is `bag.seed` in the current folder                                                                                    |
| `GHOSTBAGS_INDEXER_URL`     | `shield.ts`, `send.ts`, `unshield.ts`, `view-key.ts` | The URL of an **Indexer**                                                                                                                         |
| `GHOSTBAGS_VERIFIER_URLS`   | `send.ts`, `unshield.ts`                             | The URLs of the 3 **Verifier nodes**, split by commas. The SDK tries the next one when one fails                                                  |
| `GHOSTBAGS_RPC_URL`         | all                                                  | The RPC URL of X Layer testnet. The default is `https://testrpc.xlayer.tech`                                                                      |
| `GHOSTBAGS_APP_ID`          | `shield.ts`, `unshield.ts`                           | Your App ID, for the **App fee**. The default is `0` (no App)                                                                                     |
| `GHOSTBAGS_TOKEN`           | `shield.ts`, `send.ts`, `unshield.ts`                | The token. The default is the testnet test token `gbUSD` (6 decimals) in `contracts/deployments/1952/TestToken.json`                              |
| `GHOSTBAGS_POOL_ADDRESS`    | all                                                  | A **Pool** other than the testnet `GhostPool` of the SDK, for example one that you deployed for a test. Leave it empty to use the SDK **Pool**    |
| `GHOSTBAGS_POOL_FROM_BLOCK` | all, with `GHOSTBAGS_POOL_ADDRESS`                   | The block in which that **Pool** was deployed                                                                                                     |

An empty value is the same as no value. The wallet key goes only to `privateKeyWallet` of the SDK, which signs on your machine. The seed file holds the seed only in encrypted form. The scripts never print the key, the password or the seed, except the 24 words of a new **Bag** (see below).

## Network services

The scripts need an **Indexer** and the 3 **Verifier nodes** of the **Pool**, and the **Pool** needs its **Screener** and a **Relayer**. The testnet has no public service URLs yet. Until it has, run the services yourself, as [`packages/network/README.md`](../network/README.md) describes, and put their URLs in `.env`:

- With Docker: the [compose example](../network/README.md#compose-example) runs every service on `127.0.0.1`. Its default ports (`8081` to `8083` for the nodes, `8085` for the **Indexer**) are the ones in `.env.example`.
- With Node.js, from the root of the repository, one process for each service. Each role reads the variables in its table in `packages/network/README.md`:

  ```sh
  ROLE=verifier VERIFIER_NODE_ID=1 PORT=8081 ... node packages/network/src/main.ts
  ROLE=verifier VERIFIER_NODE_ID=2 PORT=8082 ... node packages/network/src/main.ts
  ROLE=verifier VERIFIER_NODE_ID=3 PORT=8083 ... node packages/network/src/main.ts
  ROLE=indexer PORT=8085 ... node packages/network/src/main.ts
  ROLE=screener PORT=8086 ... flock screener-key.lock node packages/network/src/main.ts
  ROLE=relayer PORT=8084 ... flock relayer-key.lock node packages/network/src/main.ts
  ```

The nodes sign with the ML-DSA-65 keys of the **Committee**, and the **Screener** signs with its own key. The **Pool** accepts only the keys in `GhostAdmin`, so only the operators of these keys can run working services for a testnet **Pool**. Set the same **Pool** (`VERIFIER_POOL_ADDRESS`, `INDEXER_POOL_ADDRESS`, `SCREENER_POOL_ADDRESS`, `RELAYER_POOL_ADDRESS`) in the services and in `GHOSTBAGS_POOL_ADDRESS`, or leave them all at the **Pool** of the SDK.

## Run

```sh
vp install
cd packages/examples
cp .env.example .env

node --env-file=.env src/open-bag.ts
node --env-file=.env src/shield.ts 0.5
GHOSTBAGS_BAG_FILE=friend.seed node --env-file=.env src/open-bag.ts
node --env-file=.env src/send.ts gb1… 0.1
node --env-file=.env src/unshield.ts 0x… 0.1
node --env-file=.env src/view-key.ts
```

Amounts are decimal text, for example `0.5`. The scripts turn them into base units with `parseAmount` (`gbUSD` has 6 decimals, so `0.5` is `500000n`) and print amounts with `formatAmount`. The **Shield** minimum is 0.1, and it is also the default amount of each script.

1. `open-bag.ts` makes a new **Bag** the first time and writes its 24 words. A real app shows them to the user one time, to write down. Anyone with the words can spend the **Bag**. The next runs open the same **Bag** from the seed file. It prints the **Ghost address** (`gb1…`) and the explorer link of the **Key bundle** registration, which the wallet pays.
2. `shield.ts <amount>` shows the **Protocol fee** and the **App fee**, approves the token when the allowance is too small, queues the **Shield**, and waits for the status `committed` and for the **Note** in the scan of the **Bag**. When the **Screener** rejects the **Shield**, it takes the **Refund** with `prepareRefund` and `submitRefund`.
3. Make a second **Bag** with another `GHOSTBAGS_BAG_FILE`, and copy its **Ghost address**.
4. `send.ts <gb1 address> <amount>` shows the plan before it sends: its status (`ready`, or `merge-first` when the **Notes** must be merged first), the number of **Merges**, the **Merge** fees, the **Network fee**, all fees, the total and the change. Then it makes each proof on your machine, sends it to the nodes and waits until the result is in a block, one step after the other. The first payment to a **Bag** opens a channel with a handshake memo; the next ones use tagged memos.
5. `unshield.ts <0x address> <amount>` shows the plan in the same way, with the **Protocol fee** and the **App fee**, runs the **Merges** of the plan, proves the **Unshield** and waits until the recipient has the tokens. The **Relayer** pays the gas, and the recipient gets `amount` minus the **Protocol fee** and the **App fee**.

6. `view-key.ts` exports the **View key** of the **Bag** and scans it as an auditor would: each **Note** with its direction (`received` or `sent`), its value and its spent status. It prints only the start of the **View key**, because the key shows every **Note** to anyone who has it.

The scripts keep no **Bag** state: each run scans the **Bag** from the first **Note** of the **Pool**. An app keeps the state of `scanBag`, and the `plan.state` of each plan, as [`sdks/ts/README.md`](../../sdks/ts/README.md) describes.
