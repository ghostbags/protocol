# @ghostbags/network

The network services of Ghost Bags: the **Verifier node**, the screener, the relayer, the indexer, the proof archive and the monitor. Each service has its own folder in `src/`. Code that more than one service uses is in `src/shared/` (environment parsing, the HTTP server and its error responses).

| Folder          | Contents                                                                                                                                                                                                   |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/`   | `env.ts` reads typed values from the environment. `http.ts` makes the app and the server. `health.ts` serves the health route of each service. `crypto-library.ts` loads the `@orbinum/crypto` WASM module |
| `src/indexer/`  | The **Indexer**: config, the chain log follower, the bundle index and route, the note index with the notes and path routes, and the health route                                                           |
| `src/verifier/` | The **Verifier node**: config, the result signer with its nonce file, the **Leader**, the co-sign route, the **Pending feed**, the health route, and the **Pool** view and `commitShields` results         |
| `src/relayer/`  | The **Relayer**: config, the feed client, the rule that sends each result once, the chain sender and the health route                                                                                      |
| `src/screener/` | The **Screener**: config, the sanctions list, the batch plan, the batch signer, the chain reader and sender, the status and health routes                                                                  |
| `src/archive/`  | The **Proof archive**: config, the directory and S3 proof stores, the proof routes, the upload checks, the health route, and the client that the **Leader** uses to send proofs                            |
| `src/monitor/`  | The monitor: config, the health and balance checks, the alert rules, the alert webhook and the status routes                                                                                               |
| `src/roles.ts`  | The list of roles that the container image can start. `ROLE` picks one                                                                                                                                     |
| `src/main.ts`   | The entry point of the image: it starts the `ROLE` service and stops it on `SIGTERM`                                                                                                                       |
| `test/`         | Unit tests and HTTP tests (`vp run @ghostbags/network#test`)                                                                                                                                               |
| `test/chain/`   | Tests on a local chain with anvil (`vp run @ghostbags/network#test:chain`)                                                                                                                                 |
| `test/storage/` | Tests against an S3-compatible server (`vp run @ghostbags/network#test:storage`). See [Storage tests](#storage-tests)                                                                                      |

## Verifier node

A **Verifier node** signs the result digest (see [`docs/interfaces.md`](../../docs/interfaces.md)) with its ML-DSA-65 key. It signs at most one result for each nonce:

- A new nonce that is higher than the last signed nonce: the node signs and stores the nonce before it returns the signature.
- The same nonce and the same result again: the node returns the stored signature. It does not sign again.
- The same nonce and a different result: the node refuses with `NonceAlreadySignedError`.
- A nonce lower than the last signed nonce: the node refuses with `StaleNonceError`.

The node keeps the last signed nonce, digest and signature in the nonce file, so a restart does not reset it. Keep this file on a disk that lasts as long as the node. If you delete it, the node can sign a second result for a nonce that it signed before. If the node cannot write the file, it does not sign. If it cannot read the file, it does not start.

The **Leader** also keeps each signed result that has not landed in the file `<VERIFIER_NONCE_FILE>.unlanded`, and it deletes the file when the result lands. After a restart it lands that result first. Keep this file on the same disk as the nonce file. If the node cannot read it, the node does not start.

The node writes no client IP address to its logs or its output.

### Leader and co-signers

One node of the **Committee** is the **Leader**. It is node 1, unless `VERIFIER_LEADER_ID` names another node. The **Leader** puts all results in order, so only one result can land for each nonce:

1. The **Leader** builds the next result from the chain state, then signs a co-sign request for its digest and sends the request to the other 2 nodes.
2. Each co-signer accepts a request only from the node that its own config names as the **Leader**, and only with a valid **Leader** signature. Then it recomputes the result itself. It signs only when its own result has the same digest. It refuses a result that it cannot recompute, or that is different from its own.
3. The **Leader** checks each co-signature. When at least 1 co-signer signs, the **Leader** signs the result too, so the result has 2 or 3 signatures. When no co-signer signs, the **Leader** does not sign, and its nonce stays free.
4. The **Leader** hands the result over and waits until it lands. It does not build the next result before that. If the result does not land, the **Leader** tries to land it again before it builds the next result.

A stopped co-signer, or one that does not answer in `VERIFIER_COSIGN_TIMEOUT_MS`, does not stop the **Leader**: 2 signatures are enough. If the **Leader** stops, no result lands until an operator moves the **Leader** to another node. To move it, set the same `VERIFIER_LEADER_ID` on all 3 nodes and restart them. The nodes do not elect a new **Leader** themselves.

The nodes need no extra secret to trust each other. The **Leader** signs each co-sign request with its committee key, and the co-signers check it with the committee public key of the **Leader**. This signature is over a different message from the result digest (see [`docs/interfaces.md`](../../docs/interfaces.md)), so it never counts as a result signature.

### Environment

All config comes from the environment. The node does not start if a value is missing or bad, and the error names the variable but never shows its value.

| Variable                         | Required | Value                                                                                                                                                                                                       |
| -------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VERIFIER_NODE_ID`               | yes      | `1`, `2` or `3`: the position of the node in the **Committee**                                                                                                                                              |
| `VERIFIER_MLDSA_KEY`             | yes      | The 32-byte ML-DSA-65 seed of the node, as `0x` and 64 hex digits. The node makes its key pair with `ml_dsa65.keygen(seed)`                                                                                 |
| `VERIFIER_COMMITTEE_PUBLIC_KEYS` | yes      | The 3 ML-DSA-65 public keys of the **Committee** (1952 bytes each, `0x` hex), in node order, split by commas. The public key of `VERIFIER_MLDSA_KEY` must be the key at the position `VERIFIER_NODE_ID`     |
| `VERIFIER_NONCE_FILE`            | yes      | The path of the nonce file                                                                                                                                                                                  |
| `VERIFIER_NODE_URLS`             | yes      | The 3 base URLs (`http` or `https`) of the nodes, in node order, split by commas. The **Leader** sends co-sign requests to them                                                                             |
| `VERIFIER_LEADER_ID`             | no       | `1`, `2` or `3`: the node that is the **Leader**. The default is `1`. Set the same value on all 3 nodes                                                                                                     |
| `VERIFIER_COSIGN_TIMEOUT_MS`     | no       | How long the **Leader** waits for each co-signer, in milliseconds, from 1 to 60000. The default is `5000`                                                                                                   |
| `RPC_URL`                        | yes      | The `http` or `https` RPC URL of the chain                                                                                                                                                                  |
| `PORT`                           | yes      | The TCP port of the HTTP server. `0` takes a free port                                                                                                                                                      |
| `HOST`                           | no       | The address that the server listens on. The default is `127.0.0.1`. Set `0.0.0.0` in a container                                                                                                            |
| `CLIENT_IP_HEADER`               | no       | The request header that holds the client IP for the rate limit, for example `CF-Connecting-IP`. Without it, the node uses the socket address. See [Client IP](#client-ip)                                   |
| `VERIFIER_POOL_ADDRESS`          | no       | The address of the **Pool**. Set it with `VERIFIER_POOL_FROM_BLOCK`, or set neither. Without a **Pool**, the node builds no results and `POST /verify` answers `NotConfigured`. See [Pool view](#pool-view) |
| `VERIFIER_NETWORK_FEE`           | no       | The lowest **Network fee** that the node takes, in base units. The default is `2000` (0.002 of a token with 6 decimals)                                                                                     |
| `VERIFIER_MAX_PROOF_BYTES`       | no       | The largest proof that the node takes, in bytes. The default is `262144`                                                                                                                                    |
| `VERIFIER_RATE_LIMIT`            | no       | How many `POST /verify` requests one client IP can send in each window. The default is `20`                                                                                                                 |
| `VERIFIER_RATE_WINDOW_MS`        | no       | The length of the rate limit window, in milliseconds. The default is `60000`                                                                                                                                |
| `VERIFIER_VERIFY_WAIT_MS`        | no       | How long `POST /verify` waits for the signed result before it answers `checking`, in milliseconds, from 0 to 60000. The default is `10000`                                                                  |
| `VERIFIER_POOL_FROM_BLOCK`       | no       | The block where the node starts to read the **Pool** logs: the deploy block of the **Pool**                                                                                                                 |
| `VERIFIER_LOG_RANGE`             | no       | The most blocks in one log request, from 1 to 100000. The default is `100` (the limit of the X Layer testnet RPC)                                                                                           |
| `VERIFIER_POLL_MS`               | no       | How often the node reads new **Pool** logs, and how often the **Leader** looks for approved **Shields**, in milliseconds. The default is `2000`                                                             |
| `VERIFIER_COMMIT_BATCH`          | no       | The most **Shields** in one `commitShields` result, from 1 to 64. The default is `16`                                                                                                                       |
| `VERIFIER_LAND_TIMEOUT_MS`       | no       | How long the **Leader** waits until a result is on the chain, in milliseconds. The default is `60000`. After that, it waits again before it builds the next result                                          |
| `VERIFIER_ARCHIVE_URL`           | no       | The base URL of the **Proof archive**. When it is set, the **Leader** sends each signed `transact` proof to the archive. See [Proof archive](#proof-archive)                                                |

For X Layer testnet, use the seed of the node (for example `TESTNET_VERIFIER_1_MLDSA_KEY`) as `VERIFIER_MLDSA_KEY`. Never put a seed in a file that is in git or in a log.

### Routes

| Route                     | Response                                                                                                                                  |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`             | `{ "service": "verifier", "status": "ok", "nodeId": 1, "lastNonce": "12" }`. `lastNonce` is `null` before the first signature             |
| `POST /internal/cosign`   | Node to node: the **Leader** asks a co-signer to sign a result. See [`docs/interfaces.md`](../../docs/interfaces.md)                      |
| `GET /pending`            | The **Pending feed**: server-sent events with the signed results that wait for a **Relayer**                                              |
| `POST /internal/pending`  | Node to node: the **Leader** gives a signed result to the other nodes for their feeds                                                     |
| `POST /verify`            | Takes the proof of a **Private send** or an **Unshield** and answers with the signed `transact` result. See [Verify route](#verify-route) |
| `GET /status/{proofHash}` | The state of a proof: `checking`, `signed`, `landed` or `rejected`                                                                        |
| `GET /network-fee`        | `{ "networkFee": "2000" }`: the lowest fee that this node takes for a **Private send** or an **Unshield**, in base units                  |

`status` is `degraded` when the last read of the **Pool** logs failed or when the notes of the node do not match the chain root.

An unknown route gives status 404 and `{ "error": "NotFound", "message": "..." }`.

### Verify route

`POST /verify` takes the proof of a **Private send** from the SDK. Any node takes it:

1. The node checks the rate limit of the client IP (`VERIFIER_RATE_LIMIT` in each `VERIFIER_RATE_WINDOW_MS`). It keeps the counts in memory only, and it never logs an IP.
2. It runs the cheap checks: the size of the body and the proof, the 2 memos, the **Network fee**, the memo hash for this chain and **Pool**, the token and its asset, the roots (each one must be one of the last 100 roots of the **Pool**), and the nullifiers (different and not spent). An **Unshield** (`src/verifier/unshield.ts`) has 1 root, 1 nullifier and an optional change memo. Its checks also read `quoteUnshield` of the **Pool** (the **App fee** must be at most the max **App fee** of the proof), and make an `eth_call` of the token `transfer` from the **Pool** to each payee, so a result whose transfer would revert is never signed.
3. Node 2 and node 3 then forward the proof to the **Leader**. They sign the forward with their committee key, so the **Leader** does not count it against the IP of the node.
4. The **Leader** builds the `transact` result: it checks the STARK proof, adds the 2 new commitments to its note tree and takes the nonce of the **Pool**. The co-signers build the same result on their own, with their own STARK check, before they sign.

The node reads the nonce, the current root, the nullifiers and the asset of the token from the **Pool** on `RPC_URL`. It takes the note tree and the last 100 roots from its [Pool view](#pool-view), and it uses them only when the root of the view is the current root of the **Pool**. While the view is behind, it reads again, up to 20 times every 500 ms. The **Leader** keeps the state of each proof in memory. The same proof sent again, to any node, gives the same result. The formats are in [`docs/interfaces.md`](../../docs/interfaces.md).

### Start

`startVerifier(env, services, options)` reads the config, opens the nonce file and starts the HTTP server. It returns a `Result` with the port, a `close` function and `submit`, or the error that stopped the start.

`services` has 2 functions. `build(request)` builds the result for a request from the chain state. The **Leader** and the co-signers call the same `build`, so a co-signer recomputes the result on its own. `land(result)` hands a signed result over and returns when it is on the chain. Without `services`, the node builds no results and refuses every co-sign request. `options.transact` holds the checks of `POST /verify` (the `TransactDeps`: the **Pool** reads, the limits and the STARK check). Without it, `POST /verify` answers `NotConfigured`.

`submit(request)` on the **Leader** builds the result, collects the signatures, lands the result and returns it with its signatures in node order. On another node, `submit` returns `NotLeaderNodeError`.

The `verifier` role of the container image starts the node with `startPoolVerifier(env)`. It reads the **Pool** variables (`loadVerifierPoolConfig`). When they are set, it starts the [Pool view](#pool-view) and calls `startVerifier(env, services, { transact })` with the services of `poolResultServices`:

```text
startPoolVerifier(env)                               start-pool.ts
  poolChain(RPC_URL, VERIFIER_POOL_ADDRESS)          pool-chain.ts: logs, nonce, root, nullifiers, assets
  followLogs -> addPoolLogs -> view                  pool-view.ts
  transact = { chain: poolTransactChain(view), VERIFIER_NETWORK_FEE, VERIFIER_MAX_PROOF_BYTES, STARK check }
  poolResultServices(...)                            pool-services.ts
    build(request)  switch request.kind
      commitShields -> buildCommitShields            commit-shields.ts
      transact      -> buildTransact(transact)       transact.ts
    land(result)    wait until nonce() > result nonce, for both kinds
  startVerifier(env, services, { transact })         start.ts: Leader, co-sign, POST /verify
  Leader only: startShieldCommitter                  shield-committer.ts
```

Without the **Pool** variables, it calls `startVerifier(env)` with no services.

### Pool view

When `VERIFIER_POOL_ADDRESS` is set, each node reads the `ShieldQueued`, `ShieldApproved`, `ShieldCommitted` and `NotesCommitted` logs of the **Pool** and keeps one view of it in memory: the public data of each **Shield**, its state (waiting, approved or committed), the note tree and the root after each `NotesCommitted` log (the last 100, as the **Pool** keeps them). After a restart, it reads the logs again from `VERIFIER_POOL_FROM_BLOCK`. Both result kinds use this view, and the node needs no **Indexer**. Each `build` reads the nonce and the current root of the **Pool** at one block and uses the view only when its root is that root.

### Shield commits

- Every `VERIFIER_POLL_MS`, the **Leader** takes up to `VERIFIER_COMMIT_BATCH` approved **Shields** that are not notes yet, in ID order, and submits the request `{ "kind": "commitShields", "input": { "shieldIds": ["1", "2"] } }`.
- `build` reads the **Pool** nonce and the current root at one block. It refuses when its view of the note tree does not have this root yet (the node has not read the last logs), or when a **Shield** is not approved in its view. Then it computes the note commitment of each **Shield** (`commitmentFromHidden(netAmount, asset, hiddenOwner)`) and the new root. A co-signer runs the same `build` on its own view, so it signs only a result that it recomputes from the chain.
- `land` waits until the **Pool** nonce is higher than the nonce of the result. The **Relayer** sends the result.

The format of the result is in [`docs/interfaces.md`](../../docs/interfaces.md#commit-shields).

### Pending feed

Before the **Leader** calls `land(result)`, it puts the signed result on its **Pending feed** and sends it to the other 2 nodes (`POST /internal/pending`). Each node checks the committee signatures and puts the result on its own feed. So a **Relayer** that reads the feed of any running node gets the result. `land` only has to wait until the result is on the chain. The **Leader** takes the result off its feed when `land` succeeds. The format is in [`docs/interfaces.md`](../../docs/interfaces.md).

## Indexer

The **Indexer** reads the `BundleRegistered` logs of `GhostDirectory` and serves each **Key bundle** by its **Ghost address**. When `INDEXER_POOL_ADDRESS` is set, it also reads the `NotesCommitted` logs of the **Pool**, keeps a copy of the note tree, and serves the notes and their Merkle paths. It also reads the `ShieldQueued` logs of the **Pool** and serves the memo of each queued **Shield**, so a wallet can find the free message numbers of its self channel without a full log scan. It keeps its data in memory, so after a restart it reads the logs again from `INDEXER_DIRECTORY_FROM_BLOCK` and `INDEXER_POOL_FROM_BLOCK`.

- It asks for logs in ranges of `INDEXER_LOG_RANGE` blocks, from the first block up to the chain head, and then waits `INDEXER_POLL_MS` before it asks for the new blocks.
- When a read fails, it writes one line to stderr without the RPC URL, and it reads the same range again at the next poll. It does not skip a block.
- It computes the **Ghost address** of each bundle itself. It skips a bundle that has no valid address, and it keeps the first bundle of each address.
- A sender must not trust the answer. The SDK checks each bundle against the address and against `GhostDirectory` (see [`docs/interfaces.md`](../../docs/interfaces.md)).
- It writes no client IP address to its logs or its output.
- It reads only the blocks that are `INDEXER_CONFIRMATIONS` blocks or more below the chain head.

Each data source has its own files in `src/indexer/`, its own log follower (`followLogs`) and its own routes, which `createIndexerApp` puts together: `bundles.ts` and `bundle-route.ts` for the **Key bundles**, `notes.ts`, `notes-route.ts` and `pool-logs.ts` for the notes, and `shield-memos.ts`, `shield-memos-route.ts` and `shield-logs.ts` for the shield memos.

### Notes and reorgs

The note follower loads the `@orbinum/crypto` WASM module at the start, and it adds the leaves of each `NotesCommitted` log to its note tree (`appendLeaves` of `@ghostbags/crypto`). It checks each log before it serves the new notes:

- `firstLeafIndex` must be the next free leaf, and the log must have 1 or more commitments and one memo for each commitment.
- Each commitment must be a digest, and the new root of its tree must be `newRoot` of the log.
- A log for leaves that the indexer has already is the same log in a new block, after a reorg. If the commitments and the memos are the same, the indexer keeps the notes and takes the new block and transaction. If they are different, the check fails.

When a check fails, the indexer stops adding notes, writes one line to stderr, and answers `/notes` and `/path` with status 503 and the code `NotesOutOfSync`. A restart reads the logs again from the first block.

The default `INDEXER_CONFIRMATIONS` is 0, so a new note is served as soon as its block is the chain head. A reorg cannot give other leaves at the same place: each result binds the old root and the **Pool** nonce, and a **Verifier node** signs at most one result for each nonce. So a reorg can only move a result to a later block (the indexer keeps the notes) or drop it until a **Relayer** sends it again (the indexer serves the notes before the **Pool** has them, and a proof with that root fails until then). Set a higher value when the indexer must serve only notes that the chain is not likely to drop.

### Environment

| Variable                       | Required | Value                                                                                                           |
| ------------------------------ | -------- | --------------------------------------------------------------------------------------------------------------- |
| `RPC_URL`                      | yes      | The `http` or `https` RPC URL of the chain                                                                      |
| `INDEXER_DIRECTORY_ADDRESS`    | yes      | The `GhostDirectory` address. Lower case, or with a correct EIP-55 checksum                                     |
| `INDEXER_DIRECTORY_FROM_BLOCK` | yes      | The block in which `GhostDirectory` was deployed (`blockNumber` in its deployments file)                        |
| `INDEXER_LOG_RANGE`            | no       | The most blocks in one log request, from 1 to 100000. The default is `100`, the limit of the public X Layer RPC |
| `INDEXER_POLL_MS`              | no       | The wait between 2 polls of the chain head, in milliseconds, from 1 to 600000. The default is `2000`            |
| `INDEXER_POOL_ADDRESS`         | no       | The **Pool** address. Set it and `INDEXER_POOL_FROM_BLOCK` together, or neither                                 |
| `INDEXER_POOL_FROM_BLOCK`      | no       | The block in which the **Pool** was deployed                                                                    |
| `INDEXER_CONFIRMATIONS`        | no       | The indexer reads a block only when the head is this many blocks after it, from 0 to 1000. The default is `0`   |
| `PORT`                         | yes      | The TCP port of the HTTP server. `0` takes a free port                                                          |
| `HOST`                         | no       | The address that the server listens on. The default is `127.0.0.1`. Set `0.0.0.0` in a container                |

For X Layer testnet, `contracts/deployments/1952/GhostDirectory.json` has the address and the block.

### Routes

| Route                               | Response                                                                                                                            |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                       | The last block of each log follower (`null` before the first read), and the state of the note tree (`null` with no **Pool**)        |
| `GET /bundle/{ghostAddress}`        | The **Key bundle** of the address, with its commitment, block and transaction. See [`docs/interfaces.md`](../../docs/interfaces.md) |
| `GET /notes?from={leaf}`            | Up to 1000 notes from a leaf index, with their memos and the current root                                                           |
| `GET /path/{leaf}`                  | The Merkle path of a leaf to the current root                                                                                       |
| `GET /shield-memos?from={shieldId}` | Up to 1000 memos of queued **Shields** from a shield ID, in shield ID order                                                         |

### Start

`startIndexer(env)` reads the config, loads the crypto library when it follows a **Pool**, starts the log followers and then the HTTP server. It returns a `Result` with the port, `directoryBlock()`, `poolBlock()`, `notes()`, `shieldMemos()` and a `close` function that stops the followers and the server, or the error that stopped the start (`CryptoLibraryLoadError` when the WASM module does not load).

## Relayer

The **Relayer** reads the **Pending feed** of 2 nodes and sends each signed result to the chain at once. When a send fails, the relayer sends the result again every `RELAYER_RETRY_MS`, until a send succeeds or a result with the same or a higher nonce lands. It does not wait for a new copy from a feed. It pays the gas with its own key. It needs no **Committee** key, because the feed gives the public keys with the signatures.

- It reads both feeds at the same time. If one feed is down, or stops, it gets the results from the other one, and it connects again every `RELAYER_RETRY_MS`.
- A node sends a keep-alive line on the feed every 15 seconds. When a feed sends nothing for `RELAYER_FEED_IDLE_MS` (45 seconds by default), the relayer closes that connection and connects again. So a connection that is open on the relayer side only (for example after a network failure) does not show as connected for long.
- It sends one transaction at a time, in the order the results arrive.
- It sends each result once. When a result has landed, it does not send a result with that nonce or a lower nonce again, from any feed. If a send fails, it sends the result again every `RELAYER_RETRY_MS`, and also when a feed gives it again.
- It sends only results for the **Pool** in `RELAYER_POOL_ADDRESS`.
- Before it sends, viem estimates the gas. A result that the chain would refuse fails there, and costs no gas.

Which **Pool** function gets a result is in `src/relayer/calls.ts`. `poolCall` maps each result kind to the **Pool** function for it: a `commitShields` result goes to `commitShields(result, signatures)` and a `transact` result to `transact(result, signatures)`. `commitShields` pays no fee. `transact` pays the **Network fee** of the **Private send** or the **Unshield** to the sender of the transaction, so the relayer gets it. An **Unshield** has the same result kind, so the relayer needs nothing more for it. A `ResultCall` can return `NoPoolFunctionError` for a kind that it does not send. The chain tests use their own `ResultCall`, which sends each result to `CommitteeVerifier.verify(digest, signatures)` to check the signatures on a chain.

### Relayer environment

| Variable                | Required   | Value                                                                                                                                              |
| ----------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RELAYER_KEY`           | yes        | The secp256k1 private key of the account that pays the gas, as `0x` and 64 hex digits                                                              |
| `RELAYER_FEED_URLS`     | yes        | The base URLs (`http` or `https`) of 2 **Verifier nodes**, split by a comma. The relayer reads `/pending` on each                                  |
| `RELAYER_POOL_ADDRESS`  | yes        | The address of the **Pool** contract                                                                                                               |
| `RELAYER_RETRY_MS`      | no         | How long the relayer waits before it connects to a feed again, in milliseconds, from 1 to 60000. The default is `1000`                             |
| `RELAYER_FEED_IDLE_MS`  | no         | How long a feed can send nothing before the relayer connects again, in milliseconds, from 1000 to 600000. The default is `45000`                   |
| `RPC_URL`               | yes        | The `http` or `https` RPC URL of the chain                                                                                                         |
| `PORT`                  | yes        | The TCP port of the health route. `0` takes a free port                                                                                            |
| `RELAYER_KEY_LOCK_FILE` | image only | The lock file of the relayer key. The container image locks it before it starts the relayer. See [Relayer in a container](#relayer-in-a-container) |
| `HOST`                  | no         | The address that the server listens on. The default is `127.0.0.1`                                                                                 |

For X Layer testnet, use `TESTNET_RELAYER_KEY` as `RELAYER_KEY`. Fund its account with OKB for gas. Never put the key in a file that is in git or in a log.

Only one process may send with a relayer key at a time, or 2 transactions can get the same account nonce. The relayer does not lock the key itself. Run the whole relayer process under `flock` on one lock file for each key, and use the same lock file for every other command that sends with that key:

```sh
flock /path/to/relayer-key.lock <command that starts the relayer>
```

`flock` waits until the lock is free. Use `flock -n` to stop at once when another process holds the lock.

The container image does this for you (see [Container image](#container-image)).

### Relayer start

`startRelayer(env, call)` reads the config, starts the health route and connects to the 2 feeds. `call` is `poolCall` unless you give another one. It returns a `Result` with the port, a `close` function and `status()`, or the error that stopped the start. Each sent, skipped or failed result is one line on the standard output, with the nonce and the transaction hash. The relayer never writes its key or the RPC URL.

`GET /health` gives `{ "service": "relayer", "status": "ok", "address": "0x…", "feeds": [{ "connected": true }, { "connected": true }], "sent": 2, "lastLandedNonce": "1" }`. `status` is `degraded` when no feed is connected, or while the last send failed and the relayer tries it again.

## Screener

The **Screener** decides the **Shields** in the **Shield queue** of one **Pool**. Each round, every `SCREENER_POLL_MS`, it:

1. reads `shieldCount()` and `getShield(id)` for each shield from the first one that still waits;
2. rejects each waiting **Shield** whose depositor is on the sanctions list, and approves the others;
3. puts the **Rejects** in batches, and the **Approvals** in one batch for each token and App, each batch with at most `SCREENER_MAX_BATCH` shields;
4. signs each batch with its ML-DSA-65 key (one signature for the whole batch) and sends `approve(batch, signature)` or `reject(batch, signature)` from its sender account.

- It decides each **Shield** once. It does not send a decision again for a **Shield** that it has decided, also when the chain still shows it as waiting for a short time. If a send fails, it tries the batch again in the next round.
- It runs one round at a time. It decides nothing in a round without a sanctions list, or when it cannot read the chain.
- At start, it reads the chain ID and the `screenerKeyHash` of the **Pool** settings. It does not start when its key is not the key of the **Pool** (`ScreenerKeyMismatchError`), so it never sends a batch that the **Pool** must refuse.
- Before it sends, viem estimates the gas. A batch that the **Pool** refuses fails there, costs no gas, and the log line names the revert (for example `ShieldNotQueued`).
- It keeps its decisions in memory. After a restart it reads the chain again from shield 1, and it decides only the **Shields** that still wait.

The sanctions list and how the **Screener** reads it are in [`docs/interfaces.md`](../../docs/interfaces.md) ("Sanctions list").

### Screener environment

| Variable                   | Required   | Value                                                                                                                                                    |
| -------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SCREENER_MLDSA_KEY`       | yes        | The 32-byte ML-DSA-65 seed of the **Screener**, as `0x` and 64 hex digits. The **Screener** makes its key pair with `ml_dsa65.keygen(seed)`              |
| `SCREENER_SENDER_KEY`      | yes        | The secp256k1 private key of the account that sends the batches and pays the gas, as `0x` and 64 hex digits                                              |
| `SCREENER_POOL_ADDRESS`    | yes        | The address of the **Pool** contract                                                                                                                     |
| `SCREENER_SANCTIONS_URL`   | no         | The `http` or `https` URL of the sanctions list: an OFAC SDN XML file or a JSON list of addresses. The default is the OFAC `SDN.XML` file                |
| `SCREENER_DENY_LIST`       | no         | More addresses to reject, split by commas                                                                                                                |
| `SCREENER_LIST_REFRESH_MS` | no         | How often the **Screener** loads the sanctions list again, in milliseconds, from 60000 to 86400000. The default is `3600000` (1 hour)                    |
| `SCREENER_POLL_MS`         | no         | The wait between 2 rounds, in milliseconds, from 1 to 600000. The default is `5000`                                                                      |
| `SCREENER_MAX_BATCH`       | no         | The most shields in one batch, from 1 to 500. The default is `50`                                                                                        |
| `RPC_URL`                  | yes        | The `http` or `https` RPC URL of the chain                                                                                                               |
| `PORT`                     | yes        | The TCP port of the HTTP server. `0` takes a free port                                                                                                   |
| `HOST`                     | no         | The address that the server listens on. The default is `127.0.0.1`. Set `0.0.0.0` in a container                                                         |
| `SCREENER_KEY_LOCK_FILE`   | image only | The lock file of the sender key. The container image locks it before it starts the **Screener**. See [Screener in a container](#screener-in-a-container) |

For X Layer testnet, use `TESTNET_SCREENER_MLDSA_KEY` as `SCREENER_MLDSA_KEY`. Its key hash is in `contracts/config/screener/1952.json`. `approve` and `reject` accept any sender, so the sender key can be any funded account. Never put a key in a file that is in git or in a log.

Only one process may send with a sender key at a time. As with the **Relayer**, run the whole **Screener** process under `flock` on the lock file of its sender key, and use the same lock file for every other command that sends with that key. The container image does this for you (see [Screener in a container](#screener-in-a-container)).

### Screener routes

| Route                           | Response                                                                                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /screen/status/{shieldId}` | `{ "shieldId": "3", "status": "rejected", "transactionHash": "0x…" }`: the status on the chain and the decision transaction of this **Screener** |
| `GET /health`                   | `{ "service": "screener", "status": "ok", "address": "0x…", "sanctionsList": { "addresses": 127, "updatedAt": "…" }, "shieldCount": "4" }`       |

The formats and error codes are in [`docs/interfaces.md`](../../docs/interfaces.md) ("Screener routes").

### Screener start

`startScreener(env)` reads the config, checks its key against the **Pool**, loads the sanctions list, starts the HTTP server and then the rounds. It returns a `Result` with the port, the `screener` and a `close` function, or the error that stopped the start. Its second argument can set `fetchText` (how the list is read), `now`, `onOutcome`, and `wrapSend`, a function that gets the batch sender and returns the sender to use (a test uses it to do a step before each transaction). Each sent or failed batch is one line on the standard output, with the decision, the shield IDs and the transaction hash. The **Screener** never writes its keys or the RPC URL. An error about the sanctions list names only the origin and the path of its URL, so a token in the query or the user info of `SCREENER_SANCTIONS_URL` stays out of the log.

## Proof archive

The **Proof archive** keeps the raw STARK proof of each `transact` result in 2 copies, so that anyone can download a proof and check the **Committee**. The name of a proof is its proof hash: `keccak256` of the proof bytes, the same `proofHash` that the **Committee** signs and that the **Pool** gets in the result.

- `PUT /proof/{proofHash}` takes a proof with its signed result. The archive stores it only when the result is a `transact` result, `keccak256(proof)` and the `proofHash` of the result are both the hash in the path, and at least 2 of the 3 **Committee** keys (`ARCHIVE_COMMITTEE_PUBLIC_KEYS`) signed the signed result digest. So anyone can send a proof, and the copies hold only proofs that the **Committee** signed. The archive writes the proof to both copies. When one copy fails, it still writes the other copy and answers 503, and the sender can send the proof again.
- `GET /proof/{proofHash}` serves the proof bytes from copy 1, or from copy 2 when copy 1 does not have it or cannot be read. `?copy=1` or `?copy=2` reads one copy only. The archive checks `keccak256` of the bytes before it serves them, and it skips a copy whose bytes have another hash.
- Each copy keeps a proof as the object or file `proof/{proofHash}` (the hash in lower case), with no other data. So a public bucket or a static web server over a copy serves the proof at `{public URL}/proof/{proofHash}`, the same path as the archive route. The S3 copies store each object with `Content-Type: application/octet-stream` and `Cache-Control: public, max-age=31536000, immutable`, because the bytes of a name never change.

When `VERIFIER_ARCHIVE_URL` is set, the **Leader** sends each `transact` proof to the archive after the **Committee** signed it and before it lands the result. Before the first try it writes the upload to the folder `<VERIFIER_NONCE_FILE>.archive`. It tries up to 3 times (after 1 s and 2 s) when the archive does not answer or answers 429 or 5xx. If the archive did not take the proof, the upload stays in the folder, and the **Leader** sends it again every 30 s, also after a restart, until the archive answers 200 (both copies stored). It deletes the upload when the archive answers 200, or when the archive refuses the proof with another 4xx status. When the node closes, it stops the tries and waits until each upload is in the folder, so the next start sends it. A refused proof or a down archive never stops the result: the node writes one line to its log and goes on. When `VERIFIER_ARCHIVE_URL` is not set, the **Leader** writes a warning at start, because it then stores no proof in the archive.

A copy is a folder (`ARCHIVE_COPY_n_DIR`) or an S3-compatible bucket (`ARCHIVE_COPY_n_S3_URL`). For 2 public copies, use 2 buckets of 2 different providers, or a bucket and a folder on another host, and make each one readable by anyone: for example a Cloudflare R2 bucket with a custom domain, an Amazon S3 bucket with a policy that allows `s3:GetObject` to everyone (behind CloudFront if you want), or Filebase, whose S3 buckets also pin each object to IPFS. Only the archive has the write keys. The S3 key needs the read, write and list permissions of the bucket, so that a missing proof gives 404 and not 403.

### Archive environment

| Variable                              | Required | Value                                                                                                                                                                 |
| ------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARCHIVE_COMMITTEE_PUBLIC_KEYS`       | yes      | The 3 ML-DSA-65 public keys of the **Committee**, as in `VERIFIER_COMMITTEE_PUBLIC_KEYS`                                                                              |
| `ARCHIVE_COPY_1_DIR`                  | one of   | The folder of copy 1. The archive makes it when it does not exist                                                                                                     |
| `ARCHIVE_COPY_1_S3_URL`               | one of   | The `http` or `https` URL of the bucket of copy 1, with the bucket in the path or in the host name, for example `https://<account>.r2.cloudflarestorage.com/<bucket>` |
| `ARCHIVE_COPY_1_S3_REGION`            | with S3  | The region of the bucket for the signature, for example `us-east-1`. Cloudflare R2 takes `auto`                                                                       |
| `ARCHIVE_COPY_1_S3_ACCESS_KEY_ID`     | with S3  | The access key ID of the bucket                                                                                                                                       |
| `ARCHIVE_COPY_1_S3_SECRET_ACCESS_KEY` | with S3  | The secret access key of the bucket                                                                                                                                   |
| `ARCHIVE_COPY_1_PUBLIC_URL`           | no       | The public `http` or `https` URL of copy 1. `GET /health` shows it, so that a client can read the copy without the archive                                            |
| `ARCHIVE_COPY_2_…`                    |          | The same variables for copy 2. Set exactly one of `ARCHIVE_COPY_n_DIR` and `ARCHIVE_COPY_n_S3_URL` for each copy                                                      |
| `ARCHIVE_MAX_PROOF_BYTES`             | no       | The largest proof that the archive takes, in bytes. The default is `262144`                                                                                           |
| `ARCHIVE_S3_TIMEOUT_MS`               | no       | How long the archive waits for each S3 request, in milliseconds, from 1 to 120000. The default is `10000`                                                             |
| `PORT`                                | yes      | The TCP port of the HTTP server. `0` takes a free port                                                                                                                |
| `HOST`                                | no       | The address that the server listens on. The default is `127.0.0.1`. Set `0.0.0.0` in a container                                                                      |

Never put an S3 secret in a file that is in git or in a log.

### Archive routes

| Route                    | Response                                                                                                                                                             |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /proof/{proofHash}` | The proof bytes (`application/octet-stream`). The header `x-ghostbags-archive-copy` names the copy, `1` or `2`                                                       |
| `PUT /proof/{proofHash}` | Stores a signed proof in both copies: `{ "proofHash": "0x…", "copies": [{ "copy": 1, "status": "stored" }, { "copy": 2, "status": "stored" }] }`                     |
| `GET /health`            | `{ "service": "archive", "status": "ok", "copies": [{ "copy": 1, "kind": "directory", "publicUrl": "https://…" }, { "copy": 2, "kind": "s3", "publicUrl": null }] }` |

The body formats and error codes are in [`docs/interfaces.md`](../../docs/interfaces.md) ("Proof archive routes").

### Archive start

`startArchive(env)` reads the config, opens the 2 copies and starts the HTTP server. It returns a `Result` with the port and a `close` function, or the error that stopped the start. The archive keeps no state in memory, so several archives can use the same 2 copies. Each failed read or write of a copy is one line on the standard error, with the copy number and the cause. The archive never writes an S3 secret.

### Storage tests

`test/storage/` checks the S3 copy against a real S3-compatible server: the store contract, and a public bucket that serves a stored proof to anyone but refuses an unsigned write. For example, with [SeaweedFS](https://github.com/seaweedfs/seaweedfs) on port 8333 and an identity config that gives the anonymous user only `Read` on the bucket `proofs`:

```sh
export ARCHIVE_TEST_S3_URL=http://127.0.0.1:8333/proofs
export ARCHIVE_TEST_S3_PUBLIC_URL=http://127.0.0.1:8333/proofs
export ARCHIVE_TEST_S3_REGION=us-east-1
export ARCHIVE_TEST_S3_ACCESS_KEY_ID=<access key> ARCHIVE_TEST_S3_SECRET_ACCESS_KEY=<secret key>
cd packages/network && vp test run --project storage
```

## Monitor

The monitor reads the health route of every service and shows the state of the network. It sends an alert when a service is down, when a service stays `degraded` (for example a **Relayer** with no connected feed), and when the gas balance of a **Relayer** or **Screener** is low.

- Every `MONITOR_POLL_MS`, it calls `GET /health` on each service in `MONITOR_SERVICES`. A service is `ok` or `degraded` as its health route says. It is `down` when the route does not answer in `MONITOR_TIMEOUT_MS`, answers with a status that is not 200, or gives a body with no `service` and `status`.
- When a health body has an `address`, the monitor reads the balance of that account on the chain in `RPC_URL`. It keeps the last address, so it still reads the balance of a stopped **Relayer**.
- It sends a `service-down` alert when a service is `down` or `degraded` in `MONITOR_FAILURES` checks in a row, and a `service-recovered` alert when the service is `ok` again. A stopped **Relayer** is `down`, and a **Relayer** with no feed is `degraded`.
- It sends a `low-balance` alert when a balance is under `MONITOR_MIN_BALANCE_WEI`, and a `balance-recovered` alert when the balance is at the minimum again. A failed balance read sends no alert and keeps the last balance.
- It sends one alert for each change, not one for each check.

### Alerts

Each alert is one line on the standard output. With `MONITOR_WEBHOOK_URL`, the monitor also sends each alert as a JSON `POST` to that URL, one alert for each request. A webhook that does not answer with a 2xx status in `MONITOR_TIMEOUT_MS` gets the alert again at the next check, in order. The monitor keeps at most 100 alerts that wait. The `text` field is a line for a person, so a chat webhook that shows `text` (for example Slack or Mattermost) can take the alerts as they are. The format is in [`docs/interfaces.md`](../../docs/interfaces.md) ("Monitor alerts").

The webhook URL can hold a token. The monitor never writes it in a log or an error.

### Monitor environment

| Variable                  | Required | Value                                                                                                                                                                                                                                             |
| ------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MONITOR_SERVICES`        | yes      | 1 to 32 entries `name=URL`, split by commas, for example `relayer=https://relayer.example,indexer=https://indexer.example,archive=https://archive.example`. A name has lower-case letters, digits and `-`. The URL is the base URL of the service |
| `MONITOR_POLL_MS`         | no       | The time between 2 checks, in milliseconds, from 1 to 3600000. The default is `30000`                                                                                                                                                             |
| `MONITOR_TIMEOUT_MS`      | no       | The time limit of each health, balance and webhook call, in milliseconds, from 1 to 60000. The default is `5000`                                                                                                                                  |
| `MONITOR_FAILURES`        | no       | The number of bad checks in a row before a `service-down` alert, from 1 to 100. The default is `2`                                                                                                                                                |
| `RPC_URL`                 | no       | The `http` or `https` RPC URL of the chain. Without it, the monitor reads no balance                                                                                                                                                              |
| `MONITOR_MIN_BALANCE_WEI` | no       | The lowest good balance, in wei. It needs `RPC_URL`. The default is `10000000000000000` (0.01 OKB)                                                                                                                                                |
| `MONITOR_WEBHOOK_URL`     | no       | The `http` or `https` URL that gets the alerts. Without it, the alerts go to the standard output only                                                                                                                                             |
| `PORT`                    | yes      | The TCP port of the routes. `0` takes a free port                                                                                                                                                                                                 |
| `HOST`                    | no       | The address that the server listens on. The default is `127.0.0.1`                                                                                                                                                                                |

### Monitor routes

| Route         | Response                                                                                                                                                  |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /status` | The state of each service, with its last health body, its address and its balance. `status` is `degraded` when a service is not `ok` or has a low balance |
| `GET /`       | The same state as plain text, one line for each service                                                                                                   |
| `GET /health` | `{ "service": "monitor", "status": "ok", "services": 7, "pendingAlerts": 0 }`. `status` is `degraded` while alerts wait for the webhook                   |

The routes are public and read only. `startMonitor(env)` reads the config, starts the HTTP server and then the checks. It returns a `Result` with the port, `views()`, `pendingAlerts()` and a `close` function, or the error that stopped the start.

## Container image

One image runs every service: `ghcr.io/ghostbags/network`. It is built for `linux/amd64` and `linux/arm64` from [`Dockerfile`](Dockerfile). The `ROLE` environment variable picks the service. All config and keys come from environment variables, and the image holds no key.

| Tag            | Image                                          |
| -------------- | ---------------------------------------------- |
| `main`         | The last commit on `main`                      |
| `<commit SHA>` | One commit on `main`, by its full 40-digit SHA |
| `1.2.3`, `1.2` | A release, from the git tag `v1.2.3`           |

| `ROLE`     | Service                                          | Environment                                   |
| ---------- | ------------------------------------------------ | --------------------------------------------- |
| `archive`  | The **Proof archive**                            | [Archive environment](#archive-environment)   |
| `indexer`  | The **Indexer**                                  | [Indexer environment](#environment-1)         |
| `monitor`  | The monitor                                      | [Monitor environment](#monitor-environment)   |
| `relayer`  | The **Relayer**, under a lock on its key         | [Relayer environment](#relayer-environment)   |
| `screener` | The **Screener**, under a lock on its sender key | [Screener environment](#screener-environment) |
| `verifier` | A **Verifier node**                              | [Verifier node environment](#environment)     |

An unknown or missing `ROLE` stops the container with exit code 1 and a message that lists the roles. A bad value in the config of the service does the same, and the message names the variable but never shows its value. The first line on the standard output is `<role>: listening on port <port>`. On `SIGTERM` or `SIGINT` the service closes its server and writes `<role>: stopped`.

The image sets `HOST=0.0.0.0` and `PORT=8080`, and it runs as the user `node` (uid 1000). Its health check calls `GET /health` on `PORT`.

```sh
docker run --rm -p 127.0.0.1:8081:8080 -v verifier-1-data:/data \
  -e ROLE=verifier --env-file env/verifier.env --env-file env/verifier-1.env \
  ghcr.io/ghostbags/network:main
curl http://127.0.0.1:8081/health
```

### Verifier node in a container

Keep the nonce file (`VERIFIER_NONCE_FILE`, for example `/data/nonce.json`) on a volume that lasts as long as the node, so a new container does not reset it. The image has the folder `/data`, which the user `node` can write.

### Relayer in a container

For `ROLE=relayer`, the image takes an exclusive `flock` on `RELAYER_KEY_LOCK_FILE` before it starts the relayer, and the relayer process holds the lock until it stops. The relayer does not start without `RELAYER_KEY_LOCK_FILE`. If another process holds the lock, the container writes one line and waits until the lock is free. Put the lock file on a folder that you mount from the host (for example `/locks`), and use the same file for every other process that sends with the key, in containers and on the host. So a second relayer with the same key waits as a standby, and it starts when the first one stops.

### Screener in a container

For `ROLE=screener`, the image does the same with `SCREENER_KEY_LOCK_FILE`, the lock file of the sender key (`SCREENER_SENDER_KEY`). The **Screener** does not start without `SCREENER_KEY_LOCK_FILE`. Use the same file for every other process that sends with the sender key. A second **Screener** with the same sender key waits as a standby.

### Client IP

`CLIENT_IP_HEADER` tells a **Verifier node** where to read the client IP for its per-IP rate limit (`clientIp` in `src/shared/client-ip.ts`). Without `CLIENT_IP_HEADER`, the client IP is the socket address. Behind a CDN or a proxy, set `CLIENT_IP_HEADER` to the header that it adds, for example `CF-Connecting-IP`. The node takes the last address in the header, because the nearest proxy adds its address at the end of a list such as `X-Forwarded-For`. If a request does not have the header, the node uses the socket address. Set the header only when every request comes through the proxy, because a client can send any header. The node never writes a client IP to its logs or its output.

### Pending feed through a proxy

The **Pending feed** sends the comment `: keep-alive` every 15 seconds when no result arrives, so a proxy does not close the idle connection. Turn off response buffering for `GET /pending` in the proxy.

### Compose example

[`docker-compose.example.yml`](docker-compose.example.yml) runs the 3 **Verifier nodes**, a **Relayer**, a **Screener**, an **Indexer**, the **Proof archive** and the monitor on one host. Each service reads its env files from [`env/`](env):

```sh
cd packages/network
for file in env/*.env.example; do cp "$file" "${file%.example}"; done
mkdir -p locks
docker compose -f docker-compose.example.yml up -d
```

Then fill in the keys in `env/*.env`. git ignores these files. Never put a key in a file that is in git or in a log.

- `env/verifier.env`: the values that are the same on the 3 nodes. For X Layer testnet, make `VERIFIER_COMMITTEE_PUBLIC_KEYS` from the committee config with `jq -r '[.nodes[].publicKey] | join(",")' contracts/config/committee/1952.json`.
- `env/verifier-1.env` to `env/verifier-3.env`: the node ID and the ML-DSA-65 seed of each node.
- `env/relayer.env`, `env/screener.env` and `env/indexer.env`: the **Relayer**, the **Screener** and the **Indexer**. The examples have the testnet addresses from `contracts/deployments/1952/`.
- `env/archive.env`: the **Proof archive**. Copy 1 is the folder `/data/proofs` on the `archive-data` volume. Fill in the bucket of copy 2 and the public URLs of both copies.
- `env/monitor.env`: the monitor. It reads the other services by their compose names. Set `MONITOR_WEBHOOK_URL` to get the alerts.

The services publish their ports on `127.0.0.1` only (`8081` to `8088`). Set `VERIFIER_1_PORT`, `VERIFIER_2_PORT`, `VERIFIER_3_PORT`, `RELAYER_PORT`, `INDEXER_PORT`, `SCREENER_PORT`, `ARCHIVE_PORT` and `MONITOR_PORT` to change them, `NETWORK_IMAGE` to use another image, and `RELAYER_LOCK_DIR` and `SCREENER_LOCK_DIR` for the folders of the key locks (the default is `./locks`). The folders must be writable for uid 1000. In production, run each **Verifier node** on its own host, with its own operator.

### Build and test the image

```sh
docker build -f packages/network/Dockerfile -t network:local .
packages/network/scripts/smoke-image.sh network:local
```

Run the build from the root of the repository. The smoke test starts a **Verifier node** with public test seeds, checks its health route, waits for a keep-alive comment on the **Pending feed**, checks that the log does not hold the seed, and stops the node. It also checks that an unknown `ROLE` fails. Give a platform (for example `linux/arm64`) and a host port as the 2nd and 3rd arguments. CI runs it for both platforms. After the smoke tests pass, a separate job pushes the image for each commit on `main` and each release tag. Only that job has `packages: write`, so a pull request build cannot push.

### Add a role

Add one line to `ROLES` in `src/roles.ts`, in name order: the role name and a function `(env) => Promise<Result<RunningService, E>>` that starts the service. Then add its env file to `env/`, a service to `docker-compose.example.yml`, and a row to the role table above.

## Local chain tests

`test:chain` builds the contracts with Foundry, starts anvil on `ANVIL_PORT`, puts the test precompile stub at the ML-DSA-65 precompile address and deploys `CommitteeVerifier`. The stub accepts a signature only after the test checks it with `xlayer-pqc`, so the test checks real ML-DSA-65 signatures. It also starts 3 local nodes and checks that their result passes `CommitteeVerifier` with 3 signatures, and with 2 signatures when node 2 is stopped. Another test deploys `GhostDirectory`, starts the **Indexer** and checks that it serves each registered bundle. The relayer tests start a relayer on 2 feeds, send the results to `CommitteeVerifier.verify` and count the transactions of the relayer account: one for each result, also when one feed is down, and none for a result that `CommitteeVerifier` refuses. The screener tests deploy `GhostPool` with the key hash of a test **Screener** key, shield from 3 accounts and check that one **Approval** batch with one signature approves the 2 clean **Shields**, that a **Reject** batch rejects the listed one, and that its depositor gets a **Refund** at once. They also start the **Screener** from the environment. The shield commit test deploys `GhostPool` with a `CommitteeVerifier`, starts 3 nodes with `startPoolVerifier`, a relayer and an **Indexer**, and approves **Shields**. It checks that the notes land through `commitShields` with the next nonce each time, that the **Indexer** root is the chain root, that the commitments and the root come again from the public logs alone, and that a late copy of a landed result reverts with `WrongNonce`. The verify route test deploys a test **Pool** (`TransactPoolStub`, with `nonce()`, `currentRoot()`, `nullifierSpent(bytes)` and `settings()`) and starts 3 nodes with `startPoolVerifier`. It checks that a **Private send** sent to node 1 or node 2 comes back with 3 signatures on the root of the **Pool** logs, that the same proof gives the same result on node 3, and that a spent nullifier gives `NullifierSpent`. The private send test deploys `GhostPool` with a `CommitteeVerifier`, starts 3 nodes and a relayer, shields and commits 2 **Notes** of one **Bag**, and sends a **Private send** to another **Bag** through `POST /verify`. It checks that the relayer lands it with `transact`, that the nullifiers are spent, that the 2 new notes and the signed root are on the chain and that the relayer gets the **Network fee**. Then the receiver spends the received **Note** against the new root, a late copy reverts with `WrongNonce` and a copy with the next nonce reverts with `SpentNullifier`. The monitor test starts a relayer for an anvil account with 0.004 ETH and checks that the webhook gets a `low-balance` alert, then a `balance-recovered` alert after the balance changes to 1 ETH, and a `service-down` alert after the relayer stops. The test files run one after the other, and each one starts its own anvil on the same `ANVIL_PORT`.

`test:chain` is a task in `vite.config.ts` with `cache: false`, so `vp run` always runs it and passes `ANVIL_PORT` to it.

```sh
ANVIL_PORT=8545 vp run @ghostbags/network#test:chain
```
