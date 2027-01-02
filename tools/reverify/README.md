# Re-verify commands

`@ghostbags/reverify` checks the **Committee** from public data only. You do not need to trust the operators of the **Verifier nodes**, the **Indexer** or the **Proof archive**.

| Command      | What it checks                                                                                                                                                                                                                                                                                |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `proof`      | Gets the proof of a `transact` transaction by its proof hash and verifies the STARK proof with the statement that it rebuilds from the on-chain public data, the chain ID and the **Pool** address.                                                                                           |
| `signatures` | Checks each **Committee** signature of a `transact` or `commitShields` transaction with the ML-DSA-65 precompile (`eth_call`), and checks each public key against the key hash of its node in the `CommitteeVerifier`.                                                                        |
| `roots`      | Reads the **Pool** logs and recomputes every shield commitment from its `ShieldQueued` event, and every new root from the leaves, from the empty tree to `currentRoot()`. The commitments of a **Private send** and the change of an **Unshield** are private, so it checks only their roots. |

Each command tells you if it agrees with the chain.

## Run from a clean clone

You need [Vite+](https://viteplus.dev/) (`vp`), as in the root README, and an RPC URL of the chain.

```sh
git clone https://github.com/ghostbags/protocol.git
cd protocol
vp install
export RPC_URL=https://testrpc.xlayer.tech

node tools/reverify/src/shell/cli.ts signatures 0x97cea60780c96b2fe75f86ba66dd7cdee68c5b9a1758457cca8baefb175d0026
node tools/reverify/src/shell/cli.ts proof 0x97cea60780c96b2fe75f86ba66dd7cdee68c5b9a1758457cca8baefb175d0026 \
  --proof-file tools/reverify/test/fixtures/testnet-proof-0x2bfd15a6.bin
node tools/reverify/src/shell/cli.ts roots 0x1D16661e0945791cb4c3393b3D5a511E5dCB779d --from-block 50426684
```

These are real X Layer testnet (chain 1952) transactions. The proof file is the proof that the **Proof archive** stored for the **Private send** `0x97ce…0026`. You can also give `--rpc <url>` instead of `RPC_URL`.

## Commands

```sh
node tools/reverify/src/shell/cli.ts proof <transaction hash> (--archive <url> | --proof-file <path>)
node tools/reverify/src/shell/cli.ts signatures <transaction hash>
node tools/reverify/src/shell/cli.ts roots <pool address> --from-block <n> [--to-block <n>] [--log-range <n>]
```

| Exit code | Meaning                                               |
| --------- | ----------------------------------------------------- |
| 0         | The command agrees with the chain                     |
| 1         | The command does not agree with the chain             |
| 2         | Usage error                                           |
| 3         | The command cannot check (for example, the RPC fails) |

### proof

1. It reads the transaction and its receipt, and decodes `transact(result, signatures)`.
2. It gets the proof: `GET <archive>/proof/<proofHash>` from a **Proof archive** or from one of its public copies, or the bytes of `--proof-file` (raw bytes, or `0x` and hex).
3. It reads the action word of `publicData`. Action 0 is a **Private send** and action 1 is an **Unshield**. An unknown action fails with `UnknownActionError`.
4. It rebuilds the library statement from `publicData`, the chain ID and the **Pool** address. For a **Private send**: roots, nullifiers, commitments, asset and fee, and the memo hash from the 2 memos (see "Private send memo hash" in [`docs/interfaces.md`](../../docs/interfaces.md)). For an **Unshield**: root, nullifier, amount, fee, asset, change commitment and recipient, and the memo hash from the App ID, the max **App fee**, the token and the change memo (see "Unshield memo hash").
5. It checks that keccak256 of the proof is the on-chain `proofHash`, that the memo hash in `publicData` is the recomputed one, and that `@orbinum/crypto` 0.3.1 accepts the proof for the statement (`verifyTransfer` for a **Private send**, `verifyUnshield` for an **Unshield**).

To support a new action, add it to `transactAction` of `@ghostbags/crypto`, and add its case to `actionProof` in `src/transact-action.ts`: it decodes the action's public data, rebuilds its statement and gives its STARK check.

The result is VALID only if all 3 checks pass. One changed byte in the proof fails the hash check and the STARK check.

The command agrees with the chain when the result is VALID, or when the transaction reverted. A `transact` can revert with a valid proof, for example a late copy of a result (`WrongNonce`) or a spent nullifier. The command does not agree with the chain only when the **Pool** accepted a result that is INVALID.

### signatures

1. It decodes the signed result and the `CommitteeSignature[]` of the `transact` or `commitShields` call.
2. It computes the signed result digest (see "Signed result digest" in [`docs/interfaces.md`](../../docs/interfaces.md)) and compares it with `resultDigest(kind, result)` of the **Pool** at the block of the transaction.
3. For each signature, it reads `keyHash(node)` of the `CommitteeVerifier` (`proofVerifier()` of the **Pool**) at that block, compares it with keccak256 of the public key, and calls the ML-DSA-65 precompile `0x786C617965720000000000000000000000000100` with `publicKey ‖ signature ‖ digest`. The precompile answers the 32-byte word 1 for a valid signature.
4. It also calls `verify(digest, signatures)` of the `CommitteeVerifier`.

The result is VALID if the digests match, the nodes are in ascending order, every signature is valid for the key of its node, and at least 2 of the 3 nodes signed.

### roots

It reads `ShieldQueued`, `ShieldCommitted` and `NotesCommitted` of the **Pool** in pages of `--log-range` blocks (at least 1, 100 by default; the public testnet RPC serves at most 100 blocks for each `eth_getLogs`). `--to-block` must not be before `--from-block`. For each `NotesCommitted`, it checks that the first leaf index follows the last one, appends the commitments to the depth-20 tree (see "Note tree" in [`docs/interfaces.md`](../../docs/interfaces.md)) and compares the root with `newRoot`. For each `ShieldCommitted` leaf, it recomputes the commitment from the net amount, asset and hidden owner of its `ShieldQueued` event, and compares the memo. At the end, it compares the root with `currentRoot()` at the last block.

Give `--from-block` as the deploy block of the **Pool** (see `contracts/deployments/<chainId>/GhostPool.json`), because the tree starts empty.

## Tests

```sh
vp run @ghostbags/reverify#test                       # unit tests, no network
RPC_URL=https://testrpc.xlayer.tech vp run --no-cache @ghostbags/reverify#test:testnet   # read-only, on X Layer testnet
```

The unit tests use recorded testnet transactions and logs (`test/fixtures/`) and the `transfer-proofs` and `unshield-proofs` vectors. The testnet tests run each command against real testnet transactions.
