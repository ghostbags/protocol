# @ghostbags/network

The network services of Ghost Bags: the **Verifier node**, the screener, the relayer, the indexer and the proof archive. Each service has its own folder in `src/`. Code that more than one service uses is in `src/shared/` (environment parsing, the HTTP server and its error responses).

| Folder          | Contents                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------ |
| `src/shared/`   | `env.ts` reads typed values from the environment. `http.ts` makes the app and the server   |
| `src/verifier/` | The **Verifier node**: config, the result signer with its nonce file, and the health route |
| `test/`         | Unit tests and HTTP tests (`vp run @ghostbags/network#test`)                               |
| `test/chain/`   | Tests on a local chain with anvil (`vp run @ghostbags/network#test:chain`)                 |

## Verifier node

A **Verifier node** signs the result digest (see [`docs/interfaces.md`](../../docs/interfaces.md)) with its ML-DSA-65 key. It signs at most one result for each nonce:

- A new nonce that is higher than the last signed nonce: the node signs and stores the nonce before it returns the signature.
- The same nonce and the same result again: the node returns the stored signature. It does not sign again.
- The same nonce and a different result: the node refuses with `NonceAlreadySignedError`.
- A nonce lower than the last signed nonce: the node refuses with `StaleNonceError`.

The node keeps the last signed nonce, digest and signature in the nonce file, so a restart does not reset it. Keep this file on a disk that lasts as long as the node. If you delete it, the node can sign a second result for a nonce that it signed before. If the node cannot write the file, it does not sign. If it cannot read the file, it does not start.

The node writes no client IP address to its logs or its output.

### Environment

All config comes from the environment. The node does not start if a value is missing or bad, and the error names the variable but never shows its value.

| Variable                         | Required | Value                                                                                                                                                                                                   |
| -------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VERIFIER_NODE_ID`               | yes      | `1`, `2` or `3`: the position of the node in the **Committee**                                                                                                                                          |
| `VERIFIER_MLDSA_KEY`             | yes      | The 32-byte ML-DSA-65 seed of the node, as `0x` and 64 hex digits. The node makes its key pair with `ml_dsa65.keygen(seed)`                                                                             |
| `VERIFIER_COMMITTEE_PUBLIC_KEYS` | yes      | The 3 ML-DSA-65 public keys of the **Committee** (1952 bytes each, `0x` hex), in node order, split by commas. The public key of `VERIFIER_MLDSA_KEY` must be the key at the position `VERIFIER_NODE_ID` |
| `VERIFIER_NONCE_FILE`            | yes      | The path of the nonce file                                                                                                                                                                              |
| `RPC_URL`                        | yes      | The `http` or `https` RPC URL of the chain                                                                                                                                                              |
| `PORT`                           | yes      | The TCP port of the HTTP server. `0` takes a free port                                                                                                                                                  |
| `HOST`                           | no       | The address that the server listens on. The default is `127.0.0.1`. Set `0.0.0.0` in a container                                                                                                        |

For X Layer testnet, use the seed of the node (for example `TESTNET_VERIFIER_1_MLDSA_KEY`) as `VERIFIER_MLDSA_KEY`. Never put a seed in a file that is in git or in a log.

### Routes

| Route         | Response                                                                                                                      |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `GET /health` | `{ "service": "verifier", "status": "ok", "nodeId": 1, "lastNonce": "12" }`. `lastNonce` is `null` before the first signature |

An unknown route gives status 404 and `{ "error": "NotFound", "message": "..." }`.

### Start

`startVerifier(env)` reads the config, opens the nonce file and starts the HTTP server. It returns a `Result` with the port and a `close` function, or the error that stopped the start.

## Local chain tests

`test:chain` builds the contracts with Foundry, starts anvil on `ANVIL_PORT`, puts the test precompile stub at the ML-DSA-65 precompile address and deploys `CommitteeVerifier`. The stub accepts a signature only after the test checks it with `xlayer-pqc`, so the test checks real ML-DSA-65 signatures.

```sh
ANVIL_PORT=8545 vp run @ghostbags/network#test:chain
```
