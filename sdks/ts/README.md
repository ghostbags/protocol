# @ghostbags/sdk

The TypeScript SDK for Ghost Bags: post-quantum privacy for stablecoins on X Layer.

The SDK has the same structure as [viem](https://viem.sh/): a client, transports and actions. It is ESM with types, and it runs in browsers and in Node.js.

> **Pre-release.** Versions `0.0.x` are for tests on X Layer testnet (chain 1952). The API can change in each `0.0.x` version.

## Install

Install an exact version:

```sh
npm install --save-exact @ghostbags/sdk
```

## Entry points

| Import                         | Contents                                                                                                                                                                                            |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@ghostbags/sdk`               | `createGhostClient`, the transports `http`, `custom` and `fallback`, the script wallet `privateKeyWallet`, the Bag helpers, the App key helpers `deriveAppKey` and `signWithAppKey`, and the errors |
| `@ghostbags/sdk/actions`       | The actions, each one a plain function `action(client, parameters)`, and `ghostActions`                                                                                                             |
| `@ghostbags/sdk/chains`        | `xLayer` (chain 196) and `xLayerTestnet` (chain 1952)                                                                                                                                               |
| `@ghostbags/sdk/prover-worker` | `serveProver`, which runs the prover in a Web Worker                                                                                                                                                |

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
- `privateKeyWallet(privateKey, http(url))` is a wallet for scripts and servers in Node.js, for example `custom(privateKeyWallet(process.env.WALLET_KEY, http(rpcUrl)))`. When an action sends a transaction, it fills in the nonce, the gas and the fees (it counts the nonces of its own transactions, so the next transaction gets the next nonce also when the RPC still shows the old count), signs the transaction with the key on the machine and sends it to the RPC with `eth_sendRawTransaction`. Its only account is the address of the key. It refuses a transaction from another address with `NoWalletAccountError`, and an action that sends it rejects with the same error. It refuses an `eth_sendTransaction` with no transaction object with `InvalidWalletRequestError`. It sends all other requests to the RPC. It throws an `InvalidPrivateKeyError` (`PrivateKeyWalletErrorType`) for a key that is not `0x` and 64 hex digits, or that is not a valid secp256k1 key, and the error does not show the key. Do not use it with the key of a user in a browser: use the user's wallet there.
- `verifiers` and `indexer` connect to the Ghost Bags network services. `fallback([...])` tries the next URL when one fails.
- `now`, `sleep` and `randomBytes` are optional. By default, the client uses the system clock, `setTimeout` and `crypto.getRandomValues`.
- `prover` is optional. By default, proofs run on the calling thread (`localProver()`). `workerProver(worker)` runs them in a Web Worker (see [Private send proof](#private-send-proof)).
- The client is a plain record. To replace a transport, spread it: `{ ...client, indexer: http(myIndexer) }`.

## Bag

A **Bag** comes from one **Bag seed**: 32 random bytes on the device. The seed never comes from a wallet signature. The 24-word backup restores the whole **Bag**.

```ts
import {
  bagSeedToMnemonic,
  createBagSeed,
  loadBagSeed,
  loadCrypto,
  mnemonicToBagSeed,
  openBag,
  saveBagSeed,
} from "@ghostbags/sdk";

await loadCrypto();

const seed = createBagSeed();
const words = bagSeedToMnemonic(seed);
await saveBagSeed({ storage: window.localStorage, seed, password });

const bag = openBag(await loadBagSeed({ storage: window.localStorage, password }));
const restored = openBag(mnemonicToBagSeed(words));
```

- `loadCrypto()` loads the `@orbinum/crypto` WASM module one time. Call it before `openBag`. In a browser, the bundler serves the `.wasm` file. In Node.js, pass the bytes: `loadCrypto({ wasm: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) })`.
- `createBagSeed()` takes 32 bytes from `crypto.getRandomValues`. Pass `randomBytes` to use another secure source.
- `bagSeedToMnemonic(seed)` gives the 24 BIP-39 English words. `mnemonicToBagSeed(words)` gives the seed back. It accepts capital letters and extra spaces, and it throws an `InvalidMnemonicError` with `reason` (`word-count`, `unknown-word` or `checksum`) and `position` for an unknown word.
- `openBag(seed)` is pure. It returns the **Bag** as frozen, readonly data with no methods: `account` (0), `owner`, `keyBundle`, `ghostAddress` (the `gb1…` **Ghost address** that other people pay), `seed`, `spendingKey` and `selfChannel`. The last 3 are secrets, so they are not enumerable: `console.log(bag)` and `JSON.stringify(bag)` do not show them, and a spread (`{ ...bag }`) does not copy them. Pass the **Bag** itself to the SDK.
- `saveBagSeed` and `loadBagSeed` keep the seed encrypted with the user's password: Argon2id (64 MiB, 3 passes, 4 lanes) and XChaCha20-Poly1305. Each call takes about 0.8 seconds in Node.js on a server CPU, and can take longer on a phone. The SDK does no I/O itself. `storage` is any object with `getItem(key)` and `setItem(key, value)`, sync or async, for example `window.localStorage` or a file in Node.js. The default key is `ghostbags.bag-seed`. Pass `key` to keep more than one seed.
- `saveBagSeed` does not replace a stored seed: it throws a `BagSeedExistsError`. Pass `overwrite: true` only when the user has the 24-word backup of the old seed.
- `loadBagSeed` throws a `WrongPasswordError` for a wrong password or a changed record, `BagSeedNotFoundError` when no seed is stored, and `InvalidEncryptedBagSeedError` when the stored text is not a seed record.
- The SDK never logs the seed, the words or the password, and no error holds them.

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

## Change an App and read its earnings

The App key changes the **App fee** or the fee recipient. A lower fee takes effect at once. A higher fee takes effect 24 hours later, so users can see it first. The fee is at most 30 basis points. Each change signs the App nonce, so a change works only one time. Any wallet can send the signed change, and the wallet that holds the **GhostPass** cannot change the App without the App key.

```ts
import { createGhostClient, custom, deriveAppKey } from "@ghostbags/sdk";
import { getApp, getAppEarnings, prepareAppChange, submitAppChange } from "@ghostbags/sdk/actions";
import { xLayerTestnet } from "@ghostbags/sdk/chains";

const client = createGhostClient({ chain: xLayerTestnet, transport: custom(window.okxwallet) });

const plan = await prepareAppChange(client, {
  appKey: deriveAppKey(bagSeed, 0),
  appId,
  feeBps: 20,
  feeRecipient: treasuryAddress,
});
if (plan.feeTiming === "after24Hours") {
  showMessage("The new fee takes effect in 24 hours.");
}
const { feeEffectiveAt, transactionHash } = await submitAppChange(client, plan);

const { feeBps, pendingFeeIncrease } = await getApp(client, { appId });
const { earnings } = await getAppEarnings(client, { appId });
for (const { token, amount } of earnings) {
  showEarnings(token, amount);
}
```

- `prepareAppChange` reads the App, signs the change with the App key over the App nonce and sends no transaction. Leave out `feeBps` or `feeRecipient` to keep the current value. When `feeBps` is left out and an increase is pending, the plan keeps the pending increase and its time.
- `plan.feeTiming` is `"now"` (a lower or equal fee), `"after24Hours"` (a higher fee) or `"atPendingIncrease"` (the same fee as the pending increase, which keeps its time). `plan.current` is the App before the change.
- `submitAppChange` simulates the call first, then sends it from `account` (or the first wallet account), and returns the change when it is in a block. `feeEffectiveAt` is the Unix time in seconds at which the new fee takes effect.
- `getApp` returns the fee that takes effect now, the fee recipient, the nonce and `pendingFeeIncrease` (`{ feeBps, effectiveAt }`, or `undefined`).
- `getAppEarnings` adds up the **App fee** events of the **Pool** for the App, for each token, from the block in which the **Pool** was deployed (or `fromBlock`) to the latest block (or `toBlock`). The events have no user addresses. It reads the logs in ranges of 100 blocks. A read from the deploy block grows with the age of the **Pool** (about 864 log requests for each day of blocks). Keep the totals and `toBlock` of the last read, pass `fromBlock: toBlock + 1n` to the next read, and add its `earnings` to the totals.

| Error                      | When                                                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------------------------- |
| `InvalidAppFeeError`       | `feeBps` is not a whole number from 0 to 30. Fields: `feeBps`, `maxFeeBps`                           |
| `InvalidAppChangeError`    | A field is bad, for example an address. Field: `field`                                               |
| `UnknownAppError`          | `GhostPass` has no App with this ID. Field: `appId`                                                  |
| `WrongAppKeyError`         | The App key is not the key of this App. Field: `appId`                                               |
| `ContractNotDeployedError` | The chain has no `GhostPass` or no `GhostPool`. Fields: `contract`, `chainId`                        |
| `AppChangeRejectedError`   | `GhostPass` refuses the call, and no transaction was sent. Field: `reason`, for example `WrongNonce` |
| `AppChangeFailedError`     | The transaction reverted or has no `AppChanged` event. Field: `transactionHash`                      |
| `NoWalletAccountError`     | The plan has no `account`, and the wallet has no account                                             |
| `WalletRejectedError`      | The wallet rejected the transaction                                                                  |
| `RpcRequestError`          | The chain RPC failed                                                                                 |

## Key bundle

A sender needs the **Key bundle** of a **Bag** to pay it. The **Bag** publishes its bundle one time in `GhostDirectory`, and a sender gets it from an **Indexer** and checks it.

```ts
import { createGhostClient, custom, http, loadCrypto, openBag } from "@ghostbags/sdk";
import { getBundle, prepareRegisterBundle, submitRegisterBundle } from "@ghostbags/sdk/actions";
import { xLayerTestnet } from "@ghostbags/sdk/chains";

await loadCrypto();
const receiver = createGhostClient({ chain: xLayerTestnet, transport: custom(window.okxwallet) });
const plan = await prepareRegisterBundle(receiver, { bag: openBag(bagSeed) });
const { transactionHash } = await submitRegisterBundle(receiver, plan);

const sender = createGhostClient({
  chain: xLayerTestnet,
  transport: http("https://testrpc.xlayer.tech"),
  indexer: http(indexerUrl),
});
const bundle = await getBundle(sender, { ghostAddress: "gb1…" });
```

- `prepareRegisterBundle` checks the bundle of the **Bag** against its **Ghost address** and reads `GhostDirectory`. It sends no transaction. `submitRegisterBundle` sends the plan from `account`, or from the first account of the wallet, and returns when the bundle is in a block. Any account can register the bundle: the account gets no rights over the **Bag**.
- `getBundle` asks `client.indexer` for the bundle. Then it checks that the bundle matches the **Ghost address** and that `GhostDirectory` has it. It returns the bundle only when both checks pass, so a bad **Indexer** cannot redirect a payment. It returns `ghostAddress`, `keyBundle`, `owner`, `xWingPublicKey`, `commitment` and the `blockNumber` of the registration from the chain.
- `getBundle` needs no `loadCrypto`. With `fallback([...])`, it tries the next **Indexer** when one does not answer or answers with a server error.

| Error                             | When                                                                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `InvalidGhostAddressError`        | The address is not a valid `gb1` address. Fields: `reason`, `prefix`                                                     |
| `KeyBundleMismatchError`          | The **Indexer** gave a bundle that does not match the address. Do not pay. Field: `ghostAddress`                         |
| `InvalidKeyBundleError`           | The **Indexer** gave a bundle that is not a valid bundle. Field: `reason`                                                |
| `BundleNotRegisteredError`        | The bundle matches the address, but `GhostDirectory` does not have it. Fields: `ghostAddress`, `commitment`              |
| `BundleNotFoundError`             | The **Indexer** has no bundle for the address. The **Bag** did not register it yet. Field: `ghostAddress`                |
| `IndexerUnavailableError`         | No **Indexer** gave a usable answer                                                                                      |
| `ServiceNotConfiguredError`       | The client has no `indexer`. Field: `service`                                                                            |
| `BundleAlreadyRegisteredError`    | `prepareRegisterBundle`: the bundle is already in `GhostDirectory`. Fields: `ghostAddress`, `blockNumber`                |
| `BundleRegistrationRejectedError` | `GhostDirectory` refuses the bundle, and no transaction was sent. Field: `reason`, for example `BundleAlreadyRegistered` |
| `BundleRegistrationFailedError`   | The transaction reverted, or it has no `BundleRegistered` event. Field: `transactionHash`                                |
| `ContractNotDeployedError`        | The chain has no `GhostDirectory`. Fields: `contract`, `chainId`                                                         |
| `NoWalletAccountError`            | The plan has no `account`, and the wallet has no account                                                                 |
| `WalletRejectedError`             | The wallet rejected the transaction                                                                                      |
| `RpcRequestError`                 | The chain RPC failed                                                                                                     |

## Shield

A **Shield** moves tokens from the wallet into a new **Note** of the **Bag**. It waits in the **Shield queue** for the **Screener**. Amounts are `bigint` values in base units: the tokens have 6 decimals, so 0.1 is `100_000n`.

```ts
import { createGhostClient, custom, http, loadCrypto, openBag } from "@ghostbags/sdk";
import { prepareShield, scanBag, submitShield } from "@ghostbags/sdk/actions";
import { xLayerTestnet } from "@ghostbags/sdk/chains";

await loadCrypto();
const bag = openBag(bagSeed);
const client = createGhostClient({
  chain: xLayerTestnet,
  appId,
  transport: custom(window.okxwallet),
  indexer: http(indexerUrl),
});

const state = await scanBag(client, { bag, state: savedState });
const plan = await prepareShield(client, { bag, state, token, amount: 100_000n });
showFees(plan.protocolFee, plan.appFee, plan.netAmount);
const { shieldId, transactionHash } = await submitShield(client, plan);
```

- `prepareShield` reads the **Protocol fee** and the **App fee** of `client.appId` from the **Pool**, and checks the minimum (0.1), the per-shield cap (100), the pool cap (5,000 USD) and **Pause**. It makes the hidden owner and the memo of the note for the net amount, in the self channel of the **Bag**, so a restore from the 24 words finds the note. It sends no transaction. Show the fees of the plan to the user before `submitShield`.
- The plan accepts at most the **App fee** that it shows (`maxAppFeeBps`). If the fee goes up before the transaction is in a block, the **Shield** reverts.
- `submitShield` sends the plan from `account`, or from the first account of the wallet. If the token allowance of the **Pool** is too small, it first sends an `approve` of `amount` and waits for it. An RPC can show the old allowance for a few seconds after the approval, so when the simulated **Shield** then fails with `TokenTransferFailed`, `submitShield` simulates it again every second, at most 10 times, before it rejects. It returns when the **Shield** is in the queue, with the shield ID and the hash of each transaction.
- To find the next free message number of the self channel, `prepareShield` reads the memos of the queued **Shields** from the indexer (`GET /shield-memos`). `state.shieldMemos` keeps the next shield ID to read and the tags of queued **Shields** of the **Bag** that are ahead of `state.channels.self.nextMessage`, so each prepare reads only the new shields. A state with no `shieldMemos` reads from shield 1.
- `plan.state` is the **Bag** state with the message number of this **Shield** used and the new `shieldMemos`. Keep it, also when you do not submit, and pass it to the next `prepareShield` or `prepareSend`, so that 2 plans never take the same message number.
- `state` is the latest **Bag** state from `scanBag`, or the `plan.state` of the last `prepareShield` or `prepareSend`. The change of a send is in the self channel too, and its message number is not in a `ShieldQueued` event, so the shield starts from `state.channels.self.nextMessage`. For a new **Bag**, `scanBag(client, { bag })` gives the first state. A state of another chain, **Pool** or **Bag** rejects with `BagStateMismatchError`.

| Error                       | When                                                                                                                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `InvalidShieldAmountError`  | The amount is not positive. Field: `amount`                                                                                                                                                                  |
| `BagStateMismatchError`     | The state is for another chain, **Pool** or **Bag**. Field: `field`                                                                                                                                          |
| `ContractNotDeployedError`  | The chain has no `GhostPool`. Fields: `contract`, `chainId`                                                                                                                                                  |
| `ShieldRejectedError`       | The **Pool** refuses the **Shield**, and no transaction was sent. Field: `reason`, for example `ShieldTooSmall`, `ShieldTooLarge`, `PoolCapExceeded`, `ShieldsPaused`, `TokenNotApproved` or `AppFeeTooHigh` |
| `ShieldFailedError`         | The approval or the shield transaction reverted, or it has no `ShieldQueued` event. Field: `transactionHash`                                                                                                 |
| `NoWalletAccountError`      | The plan has no `account`, and the wallet has no account                                                                                                                                                     |
| `CryptoNotLoadedError`      | `loadCrypto` did not run                                                                                                                                                                                     |
| `ServiceNotConfiguredError` | The client has no `indexer`. Field: `service`                                                                                                                                                                |
| `IndexerUnavailableError`   | No indexer gave the memos of the queued **Shields**                                                                                                                                                          |
| `WalletRejectedError`       | The wallet rejected the transaction                                                                                                                                                                          |
| `RpcRequestError`           | The chain RPC failed                                                                                                                                                                                         |

### Shield status

```ts
import { getShieldStatus } from "@ghostbags/sdk/actions";

const { status } = await getShieldStatus(client, { shieldId });
```

- `getShieldStatus` reads the **Shield** from the **Pool** on the chain, so it needs no **Screener** URL and it does not trust a service. It needs no `loadCrypto`.
- `status` is `waiting` (in the **Shield queue**), `approved`, `rejected`, `refunded` or `committed`. A `committed` **Shield** is a **Note** in the note tree now. After a **Reject**, the depositor can take a **Refund** at once. A **Shield** that waits 24 hours can also get a **Refund**.

| Error                      | When                                                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `ShieldNotFoundError`      | The **Pool** has no shield with this ID, or the ID is below 1. Field: `shieldId`                            |
| `UnknownShieldStatusError` | The **Pool** gives a status that this SDK version does not know. Update the SDK. Fields: `shieldId`, `code` |
| `ContractNotDeployedError` | The chain has no `GhostPool`. Fields: `contract`, `chainId`                                                 |
| `RpcRequestError`          | The chain RPC failed                                                                                        |

### Refund

```ts
import { prepareRefund, submitRefund } from "@ghostbags/sdk/actions";

const plan = await prepareRefund(client, { shieldId });
showRefund(plan.token, plan.amount);
const { amount, transactionHash } = await submitRefund(client, plan);
```

- `prepareRefund` reads the **Shield** and checks with the **Pool** that the depositor can take the **Refund** now. It sends no transaction. The plan holds the token and the whole amount of the **Shield**. Fees are paid only on an **Approve**, so a **Refund** gives back the full amount.
- Only the depositor gets the **Refund**. `account` is the depositor. With no `account`, the action uses the first account of the wallet.
- `submitRefund` sends the **Refund** and returns when it is in a block, with the refunded amount and the transaction hash.

| Error                      | When                                                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `RefundNotAvailableError`  | The **Shield** waits in the queue, and the refund delay has not ended. Fields: `shieldId`, `availableAt` (Unix seconds)    |
| `RefundRejectedError`      | The **Pool** refuses the **Refund**, and no transaction was sent. Fields: `shieldId`, `reason`, for example `NotDepositor` |
| `RefundFailedError`        | The transaction reverted or has no `ShieldRefunded` event. Fields: `shieldId`, `transactionHash`                           |
| `ShieldNotFoundError`      | The **Pool** has no shield with this ID, or the ID is below 1. Field: `shieldId`                                           |
| `NoWalletAccountError`     | The parameters have no `account`, and the wallet has no account                                                            |
| `ContractNotDeployedError` | The chain has no `GhostPool`. Fields: `contract`, `chainId`                                                                |
| `WalletRejectedError`      | The wallet rejected the transaction                                                                                        |
| `RpcRequestError`          | The chain RPC failed                                                                                                       |

## Bag balance

`scanBag` finds the **Notes** of a **Bag**, and `bagBalance` gives the **Bag balance** of one token. The **Bag balance** is the sum of the unspent **Notes** of the token.

```ts
import { bagBalance, createGhostClient, http, loadCrypto, openBag } from "@ghostbags/sdk";
import { scanBag } from "@ghostbags/sdk/actions";
import { xLayerTestnet } from "@ghostbags/sdk/chains";

await loadCrypto();
const bag = openBag(bagSeed);
const client = createGhostClient({
  chain: xLayerTestnet,
  transport: http("https://testrpc.xlayer.tech"),
  indexer: http(indexerUrl),
});

let state = await scanBag(client, { bag });
showBalance(bagBalance(state, token));

state = await scanBag(client, { bag, state });
```

- The SDK keeps no state. `scanBag` returns a new **Bag** state, and you keep it (for example in storage) and give it to the next `scanBag`. The next scan reads only the notes that came after it. With no state, `scanBag` reads every note of the **Pool**, so a **Bag** restored from the 24 words finds the same **Notes**.
- `scanBag` reads all notes from the indexer (`GET /notes`), with `fallback` to the next indexer URL. It does not tell the indexer which notes belong to the **Bag**. It opens the memos of the self channel of the **Bag** (shields and change), the handshake memos to the **Bag** and the tagged memos of the channels that they opened (payments from other **Bags**). It keeps a **Note** only when its commitment is the commitment of the leaf. A memo with a fake note does not change the balance. A copy of a memo and its commitment at a later leaf counts once.
- The first payment from a **Bag** to another **Bag** has a handshake memo (1317 bytes). It opens a channel from the sender to the receiver. The later payments to the same **Bag** have tagged memos (101 bytes) in that channel, each with a new message number and tag. `scanBag` also finds the handshakes that the **Bag** sent, so after a restore from the 24 words the next payment to the same **Bag** is a tagged memo again.
- It does not trust the indexer for the tree: it adds every commitment to its own copy of the note tree and checks that the root is the root of the indexer answer and a recent root of the **Pool** (`isRecentRoot`).
- `state.notes` holds each **Note** of the **Bag**: `leafIndex`, `commitment`, `nullifier`, `token`, `asset`, `value`, `blinding`, `channel` (`self`, or the channel of a payment from another **Bag**), `messageNumber` (0 for the note of a handshake), `blockNumber`, `transactionHash` and `spent`. Treat the state as secret: it shows the notes and their values, and it holds the channel keys, which open the payments of each channel.
- `spent` comes from `nullifierSpent(nullifier)` of the **Pool**. Each scan reads it again for every unspent **Note**, so the RPC sees the nullifiers of the **Bag**. When the read fails, `scanBag` rejects with `RpcRequestError`, so a failed read never shows a spent **Note** as unspent.
- `state.channels.self.nextMessage` is 1 more than the highest message number of the self channel in a **Note**. `scanBag` looks for message numbers up to 256 past it, in the self channel and in each payment channel.
- `state.channels.inbound` has one entry for each channel that another **Bag** opened to this **Bag**: `channel`, `nextMessage` and `openedAt` (the leaf of the handshake).
- `state.channels.outbound` has one entry for each channel that this **Bag** opened: `receiver` (the owner of the receiver), `channel`, `outgoingIndex` and `status`. A `pending` channel has a handshake that `scanBag` has not found in a leaf yet. An `open` channel also has `nextMessage` and `openedAt`. The next send to a receiver with an `open` channel uses a tagged memo, and a send to any other receiver uses a handshake with `state.channels.nextOutgoingIndex`.
- `state.tree` is the right edge of the note tree (one node for each level), so the state stays small. `state.root` is the root that the last scan checked.

| Error                       | When                                                                                                                                                                               |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ServiceNotConfiguredError` | The client has no `indexer`. Field: `service`                                                                                                                                      |
| `IndexerUnavailableError`   | No indexer URL gave the notes                                                                                                                                                      |
| `InvalidIndexerNotesError`  | The indexer answer is wrong. Field: `reason`: `page` (not a valid page), `root` (the notes do not make its root) or `unknown-root` (the root is not a recent root of the **Pool**) |
| `BagStateMismatchError`     | The state is for another chain, **Pool** or **Bag**. Field: `field`                                                                                                                |
| `UnknownAssetError`         | A **Note** has an asset that the pool settings do not have. Field: `asset`                                                                                                         |
| `ContractNotDeployedError`  | The chain has no `GhostPool`. Fields: `contract`, `chainId`                                                                                                                        |
| `CryptoNotLoadedError`      | `loadCrypto` did not run                                                                                                                                                           |
| `RpcRequestError`           | The chain RPC failed                                                                                                                                                               |

## View key

A **View key** gives an auditor read-only access to a **Bag**. `exportViewKey(bag, state)` gives the **View key** as one string, and `scanViewKey` lists the **Notes** that the **Bag** received and sent, and which of them are spent.

```ts
import { exportViewKey } from "@ghostbags/sdk";
import { scanBag, scanViewKey } from "@ghostbags/sdk/actions";

const state = await scanBag(client, { bag, state: savedState });
const viewKey = exportViewKey(bag, state);

let view = await scanViewKey(auditorClient, { viewKey });
view = await scanViewKey(auditorClient, { viewKey, state: view });
```

- The **View key** is `gbview1.` and then URL-safe base64. It holds the chain ID and the **Pool**, the owner of the **Bag**, the key of its self channel, the keys and the message counters of its payment channels (to and from other **Bags**), and the nullifier of each **Note** in the state. It does not hold the **Bag seed** or the spending key. `docs/interfaces.md` in the repository gives the byte format.
- Scan the **Bag** with `scanBag` just before the export, so that the **View key** has the latest channels and nullifiers.
- The **View key** cannot spend or sign. It has no key that makes a proof, a memo of a new payment or an App signature. `prepareSend`, `prepareUnshield` and `provePrivateSend` reject with `NoSpendingKeyError` for a **Bag** whose spending key is not the key of its owner, for example a **Bag** made from the values of a **View key**.
- Treat the **View key** as secret. It shows every **Note** and value that it can find to anyone who has it. You cannot revoke it: it also shows later **Notes** in the channels that it holds.
- `scanViewKey` works like `scanBag`: it reads all notes from the indexer, checks the root, and returns a new state that you give to the next call. With no state, it reads every note of the **Pool**. The client must be on the chain and the **Pool** of the **View key**.
- `view.notes` lists each **Note** in leaf order with `direction`: `received` (shields, change and payments to the **Bag**) or `sent` (payments from the **Bag** to another **Bag**, with `receiver`, the owner of the receiver). Each **Note** also has `leafIndex`, `commitment`, `token`, `asset`, `value`, `blinding`, `channel`, `messageNumber`, `blockNumber`, `transactionHash` and `spent`.
- `spent` is `spent` or `unspent` for a received **Note** that was in the state at the export: `scanViewKey` reads `nullifierSpent` of the **Pool** with its nullifier. It is `unknown` for every other **Note**.

What a **View key** cannot see:

- **Spent status of later Notes.** The nullifier of a **Note** needs the spending key. A **Note** that the **Bag** gets after the export (a **Shield**, a change, a payment) shows `spent: "unknown"`. A sent **Note** belongs to the receiver, so its status is always `unknown`.
- **New channels.** A payment from a **Bag** that pays this **Bag** for the first time after the export opens a new channel, and only the **Bag seed** opens it. The **View key** does not show that payment or the later payments in that channel. In the same way, it does not show the payments that this **Bag** sends to a new receiver after the export.
- Export a new **View key** to include the new channels and nullifiers.

What a **View key** sees: every **Note** of the self channel (shields and change, also after the export), and every payment in the channels that it holds, before and after the export, in both directions. This includes the first payment of each channel (the handshake). A channel to a receiver that was still `pending` at the export opens when its handshake is in a leaf.

| Error                                                 | When                                                                                                                                      |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `InvalidViewKeyError`                                 | The string is not a **View key**. Field: `reason`: `format`, `version` (a later version), `length` or `field` (a bad value)               |
| `ViewKeyMismatchError`                                | The **View key** is for another chain or **Pool** than the client. Field: `field`                                                         |
| `BagStateMismatchError`                               | `exportViewKey`: the state is of another **Bag**. `scanViewKey`: the state is for another chain, **Pool** or **View key**. Field: `field` |
| `ServiceNotConfiguredError`                           | The client has no `indexer`. Field: `service`                                                                                             |
| `IndexerUnavailableError`, `InvalidIndexerNotesError` | As in `scanBag`                                                                                                                           |
| `UnknownAssetError`                                   | A **Note** has an asset that the pool settings do not have. Field: `asset`                                                                |
| `ContractNotDeployedError`                            | The chain has no `GhostPool`. Fields: `contract`, `chainId`                                                                               |
| `CryptoNotLoadedError`                                | `loadCrypto` did not run                                                                                                                  |
| `RpcRequestError`                                     | The chain RPC failed                                                                                                                      |

## Private send

`prepareSend` plans a **Private send** and shows its fees. `submitSend` proves it, sends it to a **Verifier node** and returns when the result is in a block.

```ts
import { createGhostClient, custom, fallback, http, isGhostBagsError } from "@ghostbags/sdk";
import { prepareSend, scanBag, submitSend } from "@ghostbags/sdk/actions";
import { xLayerTestnet } from "@ghostbags/sdk/chains";

const client = createGhostClient({
  chain: xLayerTestnet,
  transport: custom(window.okxwallet),
  verifiers: fallback([http(node1), http(node2), http(node3)]),
  indexer: http(indexerUrl),
});

const state = await scanBag(client, { bag, state: savedState });
try {
  const plan = await prepareSend(client, {
    bag,
    state,
    to: ghostAddress,
    token,
    amount: 40_000_000n,
  });
  saveState(plan.state);
  if (await userAccepts(plan.amount, plan.fees.network, plan.total)) {
    const { transactionHash } = await submitSend(client, {
      ...plan,
      onStatus: ({ status }) => showProgress(status),
    });
    showDone(transactionHash);
  }
} catch (error) {
  if (isGhostBagsError(error) && error._tag === "InsufficientBalanceError") {
    showError(`You need ${error.required} base units`);
  }
}
```

- `prepareSend` reads the **Network fee** of the nodes (`GET /network-fee`) and picks the notes: the smallest unspent **Note** of the token that holds `amount` and the fee, or else the 2 **Notes** with the smallest sum that do. `plan.fees.network` is the **Network fee**, `plan.total` is `amount` plus the fee, and `plan.change` goes back to the **Bag** as a new **Note**.
- A send spends at most 2 **Notes**. If the **Bag balance** is enough but no 2 **Notes** are, the plan has **Merges** first. See "Merges" below.
- `prepareSend` reads all notes from the indexer to make the Merkle path of each spent **Note**, so the indexer does not learn which **Notes** the **Bag** spends. It checks the root against the **Pool** (`isRecentRoot`).
- For another **Bag**, `prepareSend` reads the **Key bundle** of `to` from the indexer and checks it against `GhostDirectory` (as `getBundle` does). The first payment to that **Bag** has a handshake memo. After `scanBag` has found that handshake in a leaf, the next payments to the same **Bag** have tagged memos in its channel. A send to `bag.ghostAddress` uses the self channel and reads no **Key bundle**.
- The change **Note** uses the self channel of the **Bag**, with the first message number from `state.channels.self.nextMessage` that no queued **Shield** uses. `prepareShield` uses the same rule. `plan.state` is the **Bag** state with this message number and the channel changes used. Keep `plan.state` after `prepareSend`, also when you do not submit, so that the next plan uses a new message number.
- `submitSend` makes the proof with the `prover` of the client, then sends it with `POST /verify` to the first node of `verifiers`. When a node does not answer, answers with a 5xx status, or rate-limits the request, the SDK sends the same proof to the next node. It does not make a new proof.
- Then it reads `GET /status/{proofHash}` every 500 ms until the result is `landed`, and finds the `NotesCommitted` event of the send on the chain. It reads the event again after a failed RPC request, until `timeoutMs`. If the **Leader** does not know the proof (for example after a restart), or refuses it for a short time (`PreviousResultNotLanded`, `NotEnoughSignatures`, `ChainUnavailable`, `LeaderUnavailable`, `NotLeader` or `Unavailable`), the SDK sends the same proof again until `timeoutMs`.
- `onStatus` gets `{ status: "proving" }`, then `{ status, proofHash }` for each new status of the nodes: `checking`, `signed`, `landed`.
- The notes stay unspent until the result is in a block. If the nodes refuse the proof, `submitSend` rejects with `SendRejectedError`, and no **Note** is spent. If the result is not in a block after `timeoutMs` (default 120000), it rejects with `SendNotLandedError`: a signed result can still land later, so scan the **Bag** before you spend the same **Notes** again.
- `submitSend` returns `proofHash`, `nonce` (the **Pool** nonce of the result), `transactionHash` and `blockNumber`. Scan the **Bag** after it to see the spent **Notes** and the change **Note**.

| Error                       | When                                                                                                              |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `InvalidSendAmountError`    | `amount` is not a positive number of base units. Field: `amount`                                                  |
| `InsufficientBalanceError`  | The **Bag** does not hold `amount` and every **Network fee**. Fields: `token`, `required`, `available`            |
| `BundleNotFoundError`       | `to` has no registered **Key bundle**. Field: `ghostAddress`                                                      |
| `BundleNotRegisteredError`  | The indexer gave a **Key bundle** that is not in `GhostDirectory`. Fields: `ghostAddress`, `commitment`           |
| `KeyBundleMismatchError`    | The indexer gave a **Key bundle** that is not the bundle of `to`. Do not pay. Field: `ghostAddress`               |
| `InvalidGhostAddressError`  | `to` is not a `gb1` address                                                                                       |
| `ServiceNotConfiguredError` | The client has no `verifiers` or no `indexer`. Field: `service`                                                   |
| `VerifierUnavailableError`  | No node gave the **Network fee**, or no node took the proof                                                       |
| `SendRejectedError`         | The nodes refused the proof, for example because a **Note** is spent. Fields: `proofHash`, `code` (the node code) |
| `SendNotLandedError`        | The result was not in a block after `timeoutMs`. Fields: `proofHash`, `status` (the last status), `timeoutMs`     |
| `IndexerUnavailableError`   | No indexer URL gave the notes                                                                                     |
| `InvalidIndexerNotesError`  | The indexer answer is wrong, or it has another commitment at the leaf of a spent **Note**. Field: `reason`        |
| `BagStateMismatchError`     | The state is for another chain, **Pool** or **Bag**. Field: `field`                                               |
| `NoSpendingKeyError`        | The spending key of `bag` is not the key of its owner, for example values from a **View key**                     |
| `ProverTimeoutError`        | The prover worker did not reply in time. Field: `timeoutMs`                                                       |
| `RpcRequestError`           | The chain RPC failed                                                                                              |

## Private send proof

A **Private send** spends 1 or 2 **Notes** of a **Bag** and makes 1 or 2 new **Notes**. The SDK makes its STARK proof on the device with `@orbinum/crypto` 0.3.1 (`orbinum/transfer/v1-n2`). The proof is about 175 to 180 KB.

`provePrivateSend` is a low-level action for advanced use. It proves the notes and memos that you give, and it does not plan a send, read a Bag state or take message numbers.

```ts
import { createGhostClient, custom, loadCrypto, workerProver } from "@ghostbags/sdk";
import { provePrivateSend } from "@ghostbags/sdk/actions";

await loadCrypto();

const worker = new Worker(new URL("./prover.worker.js", import.meta.url), { type: "module" });
const client = createGhostClient({
  chain,
  transport: custom(window.okxwallet),
  prover: workerProver(worker),
});

const { proof, proofHash, statement } = await provePrivateSend(client, {
  bag,
  inputs: [{ value: 1_000_000n, blinding, path }],
  outputs: [
    { value: 700_000n, owner: receiverOwner, blinding: receiverBlinding },
    { value: 298_000n, owner: bag.owner, blinding: changeBlinding },
  ],
  asset: 1,
  fee: 2_000n,
  memos: [receiverMemo, changeMemo],
});
```

The worker file, `prover.worker.js`:

```ts
import { serveProver } from "@ghostbags/sdk/prover-worker";

serveProver(self);
```

- The inputs must add up to the outputs and the **Network fee** (`fee`). Amounts are `bigint` values in base units.
- `path` is the Merkle path of the input **Note** in the note tree: 20 steps of `{ sibling, right }`.
- The SDK pads a send with 1 input or 1 output with a value-0 dummy **Note**, so each proof has 2 inputs and 2 outputs.
- The proof is valid for one chain and one **Pool**. Its `memoHash` is `keccak256(domain ‖ keccak256(memos[0]) ‖ keccak256(memos[1]))`, where `domain` comes from the chain ID and the `ghostPool` address of the client's chain. A proof for one **Pool** does not verify for another.
- `proofHash` is `keccak256(proof)`.
- `workerProver(worker)` sends the witness to the worker and gets the proof back, so the page stays responsive. The worker loads the WASM module itself. Pass `workerProver(worker, { wasm })` to give it the location or the bytes of the `.wasm` file. If the worker does not reply in `timeoutMs` (default 120000), the action rejects with `ProverTimeoutError`; start a new worker then.
- In a browser on a server CPU, one proof takes about 185 ms, on the main thread or in a worker. A phone is slower.

| Error                      | When                                                                                          |
| -------------------------- | --------------------------------------------------------------------------------------------- |
| `InvalidPrivateSendError`  | A field is bad, for example 3 inputs, a bad digest or a bad path. Field: `field`              |
| `ValueNotConservedError`   | The inputs are not the outputs and the fee. Fields: `inputTotal`, `outputTotal`, `fee`        |
| `ContractNotDeployedError` | The chain has no `GhostPool`. Fields: `contract`, `chainId`                                   |
| `TransferProveError`       | `@orbinum/crypto` refused the witness, for example because the same **Note** is spent twice   |
| `CryptoNotLoadedError`     | `loadCrypto()` was not called                                                                 |
| `NoSpendingKeyError`       | The spending key of `bag` is not the key of its owner, for example values from a **View key** |
| `CryptoLoadError`          | The worker cannot load the WASM module                                                        |
| `ProverWorkerError`        | The worker reply is not a proof, for example because the worker runs another SDK version      |
| `ProverTimeoutError`       | The worker did not reply in `timeoutMs`, for example because it stopped. Field: `timeoutMs`   |

## Unshield

An **Unshield** moves tokens from one **Note** of the **Bag** to any public address. The recipient needs no gas: a **Relayer** sends the transaction and gets the **Network fee**.

```ts
import { createGhostClient, fallback, http, loadCrypto, openBag } from "@ghostbags/sdk";
import { prepareUnshield, scanBag, submitUnshield } from "@ghostbags/sdk/actions";
import { xLayerTestnet } from "@ghostbags/sdk/chains";

await loadCrypto();
const bag = openBag(bagSeed);
const client = createGhostClient({
  chain: xLayerTestnet,
  appId,
  transport: http("https://testrpc.xlayer.tech"),
  indexer: http(indexerUrl),
  verifiers: fallback([http(verifier1), http(verifier2), http(verifier3)]),
});

const state = await scanBag(client, { bag });
const plan = await prepareUnshield(client, { bag, state, token, amount: 600_000n, recipient });
showFees(plan.protocolFee, plan.appFee, plan.networkFee, plan.netAmount);
const { transactionHash } = await submitUnshield(client, plan);
```

- `prepareUnshield` picks the smallest unspent **Note** of the token that holds `amount` and the **Network fee**, or the `note` that you pass. If no **Note** is large enough, the plan has **Merges** first. See "Merges" below. It reads the **Protocol fee** and the **App fee** of `client.appId` from the **Pool** (`quoteUnshield`), reads all notes from the indexer to make the Merkle path of the **Note** on the device, and checks the root against the **Pool**. It sends nothing. Show the fees to the user before `submitUnshield`.
- The recipient gets `netAmount` = `amount` - **Protocol fee** - **App fee**. The **Bag** spends `total` = `amount` + **Network fee** + `mergeFees`. The rest of the **Note** goes to a change **Note** in the self channel of the **Bag** (`plan.change`), so a restore from the 24 words finds it. The change takes its message number with the same rule as the change of a send. Keep `plan.state` after `prepareUnshield`, as after `prepareSend`.
- The plan accepts at most the **App fee** that it shows (`maxAppFeeBps`), or the `maxAppFeeBps` that you pass. If the **App fee** goes up above it, the **Verifier nodes** refuse the **Unshield**.
- `prepareUnshield` reads the **Network fee** of the nodes (`GET /network-fee`), as `prepareSend` does.
- `submitUnshield` makes the STARK proof on the device (`orbinum/unshield/v1`, about 170 KB, with `localProver()` only for now), sends it to `POST /verify` of the **Verifier nodes** with `fallback`, and then follows the same steps as `submitSend`: the next node on failure with the same proof, `GET /status/{proofHash}`, and the same proof again after a short refusal. It finds the transaction by the `Unshielded` event of the **Pool**. `onStatus` gets the same values as in `submitSend`. It returns `proofHash`, `nonce`, `transactionHash`, `blockNumber`, `recipient`, `amount` and `netAmount`.
- The proof binds the chain, the **Pool**, the App ID, the max **App fee**, the token, the recipient and the change memo. A change to any of them makes the proof or the `transact` fail.

| Error                                                 | When                                                                                                                                                  |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `InvalidUnshieldError`                                | A field is bad, for example a recipient that is not an address or an amount that is not positive. Field: `field`                                      |
| `InsufficientBalanceError`                            | The **Notes** of the token do not hold the amount and every **Network fee**. Fields: `token`, `required`, `available`                                 |
| `NoteTooSmallError`                                   | The `note` that you pass does not hold the amount and the **Network fee**. Fields: `noteValue`, `amount`, `fee`                                       |
| `InvalidAppFeeError`                                  | The **App fee** now is above the max **App fee**. Fields: `feeBps`, `maxFeeBps`                                                                       |
| `NoteNotInTreeError`                                  | The indexer has another commitment at the leaf of the **Note**. Scan the **Bag** again. Field: `leafIndex`                                            |
| `UnshieldRejectedError`                               | The **Verifier nodes** refused the **Unshield**. Fields: `proofHash`, `code`, for example `NullifierSpent`, `AppFeeTooHigh` or `TokenTransferRefused` |
| `UnshieldNotLandedError`                              | The result was not in a block after `timeoutMs` (default 120000). Fields: `proofHash`, `status`, `timeoutMs`                                          |
| `VerifierUnavailableError`                            | No **Verifier node** gave the **Network fee** or took the proof                                                                                       |
| `ProverWorkerError`                                   | The client has a worker prover. Use `localProver()` to unshield                                                                                       |
| `UnshieldProveError`                                  | `@orbinum/crypto` refused the witness                                                                                                                 |
| `ServiceNotConfiguredError`                           | The client has no `indexer` or no `verifiers`. Field: `service`                                                                                       |
| `BagStateMismatchError`                               | The state is for another chain, **Pool** or **Bag**. Field: `field`                                                                                   |
| `NoSpendingKeyError`                                  | The spending key of `bag` is not the key of its owner, for example values from a **View key**                                                         |
| `IndexerUnavailableError`, `InvalidIndexerNotesError` | As in `scanBag`                                                                                                                                       |
| `ContractNotDeployedError`                            | The chain has no `GhostPool`. Fields: `contract`, `chainId`                                                                                           |
| `CryptoNotLoadedError`                                | `loadCrypto` did not run                                                                                                                              |
| `RpcRequestError`                                     | The chain RPC failed                                                                                                                                  |

## Merges

A **Merge** is a **Private send** from a **Bag** to itself that joins 2 **Notes** into 1. A send spends at most 2 **Notes** and an **Unshield** spends 1. When the **Bag balance** is enough but its **Notes** are not, `prepareSend` and `prepareUnshield` plan the **Merges** first, and `submitSend` and `submitUnshield` run them.

```ts
const plan = await prepareUnshield(client, { bag, state, token, amount: 40_000_000n, recipient });
saveState(plan.state);
const fees = [...plan.merges.map((merge) => merge.fee), plan.networkFee];
if (await userAccepts(plan.merges.length, fees, plan.protocolFee, plan.appFee, plan.total)) {
  const { transactionHash, merges } = await submitUnshield(client, {
    ...plan,
    onStep: ({ step, steps, action }) => showStep(`${step + 1} of ${steps}: ${action}`),
  });
  showDone(
    transactionHash,
    merges.map((merge) => merge.transactionHash),
  );
}
```

- `plan.status` is `"ready"` when no **Merge** is needed, and `"merge-first"` when the plan has **Merges**. `plan.merges` is empty in a ready plan.
- Each **Merge** in `plan.merges` has 2 `inputs`, `value` (the new **Note**: the 2 inputs minus the fee) and `fee` (the **Network fee** of the **Merge**). An input is `{ source: "note", note }` for a **Note** of the **Bag**, or `{ source: "merge", merge }` for the new **Note** of an earlier **Merge** in the list.
- The fees: `plan.fees.merges` (send) and `plan.mergeFees` (unshield) are the sum of the **Merge** fees. `plan.total` includes them.
- The SDK picks the fewest **Merges**. It joins the largest **Notes** first, and it does not merge a **Note** that is not larger than the **Network fee**. No **Merge** happens when 1 **Note** (unshield) or 2 **Notes** (send) hold the amount and the fee.
- `submitSend` and `submitUnshield` run the **Merges** in order. Each **Merge** lands in a block, and the SDK scans the **Bag** until the indexer has its new **Note**, before the next step starts. Then the send or the unshield runs with the last new **Note**. `onStep` gets `{ step, steps, action }` before each step, with `action` `"merge"`, `"send"` or `"unshield"`, and `onStatus` gets the statuses of each proof.
- The return value has `merges`: the `proofHash`, `nonce`, `transactionHash` and `blockNumber` of each **Merge**.
- A chain or indexer read that fails between 2 steps (for example a public RPC that is a block behind, or an indexer that answers 503) is read again until `timeoutMs`. If a step fails, the later steps do not run. The **Merges** that landed stay in the **Bag** as new **Notes**. Scan the **Bag** and prepare the action again.
- The send or the unshield uses the payment and change memos of the plan, so keep `plan.state` as after any other plan. The **Merges** take the next self-channel numbers when they run.
- `planMerges(notes, { amount, fee, action })` is the pure planner that the actions use, with `action` `"send"` or `"unshield"`. It gives `{ status: "planned", merges, inputs, value }`, where `inputs` are the inputs of the last step and `value` is their sum, or `{ status: "insufficient", required, available }`.

| Error                     | When                                                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `MergedNoteNotFoundError` | A **Merge** landed, but the indexer did not give its new **Note** before `timeoutMs`. Fields: `transactionHash`, `timeoutMs` |
| `SendRejectedError`       | The **Verifier nodes** refused a **Merge**. Fields: `proofHash`, `code`                                                      |
| `SendNotLandedError`      | A **Merge** was not in a block after `timeoutMs`. Fields: `proofHash`, `status`, `timeoutMs`                                 |

## GhostAccount

A **GhostAccount** is a public account that only an ML-DSA-65 key of the **Bag** controls. Its address comes from the key, so an **Unshield** can pay it before it exists. Deploy it when you want to spend, then call any contract with a signed `execute`. Your normal wallet sends these transactions and pays their gas.

```ts
import { deriveAccountKey } from "@ghostbags/sdk";
import {
  getGhostAccount,
  prepareDeployGhostAccount,
  prepareGhostAccountExecute,
  prepareUnshield,
  submitDeployGhostAccount,
  submitGhostAccountExecute,
  submitUnshield,
} from "@ghostbags/sdk/actions";
import { encodeFunctionData, erc20Abi } from "viem";

const accountKey = deriveAccountKey(bagSeed, 0);
const { address } = await getGhostAccount(client, { accountKey });

const unshield = await prepareUnshield(client, { bag, state, token, amount, recipient: address });
await submitUnshield(client, unshield);

await submitDeployGhostAccount(client, await prepareDeployGhostAccount(client, { accountKey }));

const call = await prepareGhostAccountExecute(client, {
  accountKey,
  to: token,
  data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] }),
});
const { transactionHash } = await submitGhostAccountExecute(client, call);
```

- `deriveAccountKey(bagSeed, n)` makes the ML-DSA-65 key with the label `ghostbags/account/mldsa/{n}`. It is a pure helper. The same seed and `n` always give the same key, and another `n` gives another account.
- `getGhostAccount` reads the address from the GhostAccount factory (`accountAddress(keccak256(publicKey))`), and whether the account is deployed and its nonce. It sends nothing.
- `prepareDeployGhostAccount` refuses an account that is already deployed. `submitDeployGhostAccount` sends `deploy` from the wallet account (`account`, or the first account of the wallet) and returns `ghostAccount`, `transactionHash` and `blockNumber`.
- `prepareGhostAccountExecute` reads the nonce, signs the execute digest with the account key on the device and returns the plan: `ghostAccount`, `call` (`to`, `value`, `data`; `value` and `data` are `0n` and `0x` if you do not pass them), `nonce`, `digest`, `publicKey` and `signature`. `submitGhostAccountExecute` runs the call first and sends it only if it does not revert. It returns `transactionHash`, `blockNumber` and `nonce`. A plan is good for one nonce: prepare the next call after the last one is in a block.

| Error                                    | When                                                                                                                             |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `InvalidAccountKeyIndexError`            | The key number is not a whole number from 0 to 4294967295. Field: `index`                                                        |
| `InvalidBagSeedError`                    | The **Bag seed** is not 32 bytes. Field: `length`                                                                                |
| `InvalidAccountKeyError`                 | The account key cannot sign. Derive it again                                                                                     |
| `InvalidGhostAccountCallError`           | `to` is not an address, `value` is negative, or `data` is not hex bytes. Field: `field`                                          |
| `GhostAccountAlreadyDeployedError`       | The account is already deployed. Field: `ghostAccount`                                                                           |
| `GhostAccountNotDeployedError`           | The account is not deployed yet. Deploy it first. Field: `ghostAccount`                                                          |
| `GhostAccountRejectedError`              | The transaction would revert, so it was not sent. Fields: `reason`, for example `WrongNonce`, `InvalidSignature` or `CallFailed` |
| `GhostAccountFailedError`                | The transaction reverted or has no `AccountDeployed` or `Executed` event. Field: `transactionHash`                               |
| `NoWalletAccountError`                   | The wallet has no account                                                                                                        |
| `ContractNotDeployedError`               | The chain has no `ghostAccountFactory`. Fields: `contract`, `chainId`                                                            |
| `WalletRejectedError`, `RpcRequestError` | The wallet rejected the transaction, or the chain RPC failed                                                                     |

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

The package depends on [`viem`](https://viem.sh/), [`better-result`](https://github.com/dmmulroy/better-result), [`@orbinum/crypto`](https://github.com/orbinum/crypto), [`@noble/hashes`](https://github.com/paulmillr/noble-hashes), [`@noble/ciphers`](https://github.com/paulmillr/noble-ciphers), [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum) [`@scure/bip39`](https://github.com/paulmillr/scure-bip39) and [`@scure/base`](https://github.com/paulmillr/scure-base), each at an exact version.

## Source

The source, the issues and the docs are at [github.com/ghostbags/protocol](https://github.com/ghostbags/protocol) in `sdks/ts`.
