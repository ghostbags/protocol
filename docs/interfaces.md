# Interfaces

This page gives the byte formats that the contracts, the network services and the SDKs share. If a format here and the code are different, the code has a bug.

The [test vectors](test-vectors.md) have worked examples for each format.

## Notation

- `‖` means "and then" (concatenation of bytes).
- `keccak256` is the Keccak-256 hash of Ethereum.
- `uint256` is 32 bytes, big-endian. `address` is 20 bytes. A `bytes32` value is 32 bytes.
- A **root** is a Merkle root of the note tree. It is a digest of `@orbinum/crypto`: 48 bytes (12 little-endian 32-bit words). The formats on this page copy the 48 bytes as they are.
- Each format is a packed encoding: the fields are joined with no length prefix and no padding. This is the same as Solidity `abi.encodePacked` with the types in the table. All fields have a fixed length, so 2 different inputs cannot give the same bytes.

## Proof chain domain

The proof chain domain binds a value to one chain and one **Pool** contract.

```
domain = keccak256("GhostBags.v1" ‖ chainId ‖ pool)
```

| Field     | Type      | Bytes | Value                                                        |
| --------- | --------- | ----- | ------------------------------------------------------------ |
| tag       | `bytes12` | 12    | The ASCII text `GhostBags.v1` (`0x47686f7374426167732e7631`) |
| `chainId` | `uint256` | 32    | The EVM chain ID. X Layer is 196. X Layer testnet is 1952.   |
| `pool`    | `address` | 20    | The address of the **Pool** contract                         |

The input is 64 bytes. The **Pool** computes the domain with `block.chainid` and `address(this)`. Other hashes that must be valid for only one **Pool** use this domain as their first input.

## Signed result digest

The **Committee** signs one digest for each result. The **Pool** computes the same digest from the result that it gets, and checks the ML-DSA-65 signatures over it. The signed message is the 32-byte digest.

```
digest = keccak256(
  "GhostBags.v1" ‖ chainId ‖ pool ‖ kind ‖ proofHash ‖ keccak256(publicData) ‖ oldRoot ‖ newRoot ‖ nonce
)
```

| Field                   | Type      | Bytes | Value                                                                                       |
| ----------------------- | --------- | ----- | ------------------------------------------------------------------------------------------- |
| tag                     | `bytes12` | 12    | The ASCII text `GhostBags.v1`                                                               |
| `chainId`               | `uint256` | 32    | The EVM chain ID                                                                            |
| `pool`                  | `address` | 20    | The address of the **Pool** contract                                                        |
| `kind`                  | `uint8`   | 1     | `0x00` for a `transact` result, `0x01` for a `commitShields` result                         |
| `proofHash`             | `bytes32` | 32    | The hash that names the proof of the result                                                 |
| `keccak256(publicData)` | `bytes32` | 32    | The hash of the public data of the result. `publicData` can have any length, also 0.        |
| `oldRoot`               | root      | 48    | The root before the result. The **Pool** accepts the result only if it is the current root. |
| `newRoot`               | root      | 48    | The root after the result                                                                   |
| `nonce`                 | `uint256` | 32    | The **Pool** nonce of the result. Each nonce can have only one result.                      |

The input is 257 bytes. The first 64 bytes are the same as the input of the proof chain domain.

The digest itself does not check `proofHash` or `publicData`. The `transact` and `commitShields` calls of the **Pool** give their meaning.

## Note tree

The **Pool** keeps the note commitments in a Merkle tree of depth 20 (2^20 leaves). The `@orbinum/crypto` 0.3.1 proofs use this tree. Every value in it is a library digest of 48 bytes.

- A node is `C(left, right)`, where `C` is the library compression. `hiddenOwner(left, right)` of `@orbinum/crypto` computes `C` for any 2 digests.
- The empty leaf `e_0` is the zero digest: 48 zero bytes.
- The root of an empty subtree of height `k + 1` is `e_(k+1) = C(e_k, e_k)`. The root of the empty tree is `e_20`. It is the first root of the **Pool**.
- Leaves fill from index 0, from left to right. A place with no leaf holds the empty subtree of its height.
- A Merkle path has 20 steps, from the leaf to the root. Each step is `{ sibling, right }`. `right` is true when the node on the path is the right child, so the next node is `C(sibling, node)`. Otherwise it is `C(node, sibling)`. This is the path format of the library `merkleRoot(leaf, path)`.

The `empty-subtrees` test vectors hold `e_0` to `e_20`. The `note-trees` test vectors hold small trees with their roots and paths.

### Committed notes

The **Pool** adds leaves to the note tree only in `commitShields` and `transact`. Each call that adds leaves emits one `NotesCommitted` event. The event and the 2 reads are in `contracts/src/INoteTree.sol`, and the **Pool** implements them.

| Item                                                                                                      | Value                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `event NotesCommitted(uint256 indexed firstLeafIndex, bytes[] commitments, bytes[] memos, bytes newRoot)` | The leaves that one call added, in leaf order, with one memo for each leaf and the root after them. Topic 0 is `0x2211a4d44df55cbe2b153f8ecefaa27bb8ea7f0ca827c8a7faecb044036b1589` |
| `noteCount() view returns (uint256)`                                                                      | The number of leaves in the tree                                                                                                                                                    |
| `currentRoot() view returns (bytes)`                                                                      | The current root (48 bytes). Before the first leaf, it is `e_20`                                                                                                                    |

- `firstLeafIndex` is `noteCount()` before the call. There are no gaps and no overlaps, so the leaves of all events, in log order, make the tree.
- `commitments` has 1 or more items. Each item is a note commitment: a digest of 48 bytes, with 12 little-endian 32-bit words that are each less than 2130706433 (`KoalaBearDigest.isCanonical`).
- `memos` has one item for each commitment, and `memos[i]` is the memo of the note `commitments[i]`. In `commitShields`, it is the `memo` of the **Shield** from its `ShieldQueued` event (101 bytes). In `transact`, it is the memo of output `i` of the proof, the same memo that the private send memo hash binds.
- `newRoot` is the root after the leaves. It is the signed `newRoot` of the result, and `currentRoot()` gives it after the call.

An **Indexer** can build the tree from these events alone, and check each `newRoot`.

## Payment memos

A **Private send** has 2 outputs and one memo for each output, in output order: output 0 is the payment to the receiver and output 1 is the change to the sender. Each memo is a memo of `@orbinum/crypto` 0.3.1 that holds the note `{ value, asset, blinding }` of its output.

| Memo                                      | Format                        | Channel                                                                    |
| ----------------------------------------- | ----------------------------- | -------------------------------------------------------------------------- |
| First payment from a **Bag** to a **Bag** | Handshake, 1317 bytes, `0x12` | Opens a new channel from the sender to the receiver. The note is message 0 |
| Later payments to the same **Bag**        | Tagged, 101 bytes, `0x11`     | The open channel to the receiver, message 1, 2, 3 and so on                |
| Change                                    | Tagged, 101 bytes, `0x11`     | The self channel of the sender                                             |
| Payment from a **Bag** to itself          | Tagged, 101 bytes, `0x11`     | The self channel. It needs no handshake                                    |

```
handshake = 0x12 ‖ X-Wing ciphertext (1120 bytes) ‖ outgoing tag (16 bytes) ‖ sender recovery block (96 bytes) ‖ note ciphertext (84 bytes)
tagged    = 0x11 ‖ tag (16 bytes) ‖ note ciphertext (84 bytes)
```

- The sender seals a handshake with `sealHandshake(senderSeed, 0, outgoingIndex, orbinumAddress, keyBundle, note)`. `orbinumAddress` is the `orbpq1` form of the receiver's **Ghost address**, and `keyBundle` is the receiver's **Key bundle**, checked against the address and against `GhostDirectory` first (see "Ghost address and key bundle"). The library gives the memo and the 32-byte channel. The same inputs always give the same memo.
- `outgoingIndex` counts the handshakes of the sender from 0. Each handshake takes the next index, so no 2 handshakes use the same key. The outgoing tag of the memo is `outgoingTag(senderSeed, 0, outgoingIndex)`, so the sender finds its own handshakes again after a restore and opens them with `openOutgoing` to the channel and the receiver's owner.
- A tagged payment is `sealTagged(channel, n, note)`. Each message number of a channel is used once. The sender uses the next number of the channel and adds 1.
- The sender uses a channel for tagged payments only after it has found the handshake of the channel in a committed leaf. Until then, the next payment to the same receiver is a new handshake, because the receiver cannot open tagged memos of a channel whose handshake is not on the chain.
- Every memo in the self channel (a **Shield**, the change of a send or an **Unshield**, a payment to the **Bag** itself) takes its number with one rule: the first number from the next number of the **Bag** state whose tag is not in a `ShieldQueued` memo. The next number of the state is then that number plus 1. A **Shield** always starts from the state, so it does not use the number of a change note, and a change does not use the number of a queued **Shield**.
- The receiver opens a handshake with `openHandshake(receiverSeed, 0, memo)` and gets the channel and the note. It keeps the note and the channel only when the note commitment is the leaf. Then it watches the tags of the channel from message 1.

## View key

A **View key** is read-only access to a **Bag**. It is one string: `gbview1.` and then the bytes below in URL-safe base64 with no padding. The `1` is the version. A reader refuses another version.

| Bytes | Field                                                               |
| ----- | ------------------------------------------------------------------- |
| 8     | `chainId`, big-endian                                               |
| 20    | `pool`, the `GhostPool` address                                     |
| 48    | `owner`, the owner digest of the **Bag**                            |
| 32    | The key of the self channel, `selfChannel(seed, 0)`                 |
| 4     | The next message number of the self channel, from 1                 |
| 4     | The count of inbound channels, then for each one the 40 bytes below |
| 32    | The channel key                                                     |
| 4     | The next message number, from 1                                     |
| 4     | `openedAt`, the leaf of the handshake that opened it                |
| 4     | The count of outbound channels, then for each one the bytes below   |
| 1     | The status: 0 is pending, 1 is open                                 |
| 48    | `receiver`, the owner digest of the receiver                        |
| 32    | The channel key                                                     |
| 4     | The outgoing index of its handshake                                 |
| 4     | Only when open: the next message number, from 1                     |
| 4     | Only when open: `openedAt`                                          |
| 4     | The count of notes, then for each one the 96 bytes below            |
| 48    | The note commitment                                                 |
| 48    | Its nullifier, `nullifier(commitment, spendingKey)`                 |

All numbers are big-endian. Every digest must be canonical. A reader refuses a wrong prefix or base64 (`format`), another version (`version`), too few or too many bytes (`length`), and a bad digest, a message number of 0 or an unknown status (`field`).

The **View key** holds no **Bag seed** and no spending key. With `@orbinum/crypto` 0.3.1, the nullifier of a note needs the spending key, and opening a new handshake needs the **Bag seed**. So the **View key** carries the nullifiers of the notes that the **Bag** knows at the export, and the keys of the channels that it knows. It cannot find the status of later notes or the channels that open after the export.

## Private send memo hash

A **Private send** proof (`orbinum/transfer/v1-n2` of `@orbinum/crypto` 0.3.1) has one free 32-byte public value, `memoHash`. The verifier rejects the proof when `memoHash` changes. Ghost Bags puts the proof chain domain and the 2 memos in it, so a proof is valid for one chain, one **Pool** and one pair of memos:

```
memoHash = keccak256(domain ‖ keccak256(memo1) ‖ keccak256(memo2))
```

| Field              | Type      | Bytes | Value                                                   |
| ------------------ | --------- | ----- | ------------------------------------------------------- |
| `domain`           | `bytes32` | 32    | The proof chain domain of the chain ID and the **Pool** |
| `keccak256(memo1)` | `bytes32` | 32    | The hash of the memo of the first output                |
| `keccak256(memo2)` | `bytes32` | 32    | The hash of the memo of the second output               |

The input is 96 bytes. Each memo is hashed first, so 2 different pairs of memos cannot give the same input. The **Pool** computes `memoHash` from `block.chainid`, `address(this)` and the 2 memos that it gets, and the **Committee** checks the proof with that `memoHash`. The library uses all 256 bits of `memoHash`, so no mask is necessary.

The statement of a **Private send** proof is the library JSON:

```json
{
  "air": "orbinum/transfer/v1-n2",
  "roots": ["<96 hex>", "<96 hex>"],
  "nullifiers": ["<96 hex>", "<96 hex>"],
  "commitments": ["<96 hex>", "<96 hex>"],
  "asset": 1,
  "fee": "2000",
  "memoHash": "<64 hex>"
}
```

- `fee` is the **Network fee** in base units, a decimal string.
- A **Private send** always has 2 inputs and 2 outputs. A send with 1 input or 1 output adds a value-0 dummy **Note** with random keys. A dummy input uses the Merkle path of the real input.
- The proof hash of a **Private send** is `keccak256(proof)`.

## Transact result of a private send

The **Committee** signs a `transact` result for each **Private send** (the signed result digest with `kind` `0x00`). The **Leader** builds it, and each co-signer builds it again on its own and checks the STARK proof itself before it signs.

| Field        | Value                                                                                                                |
| ------------ | -------------------------------------------------------------------------------------------------------------------- |
| `proofHash`  | `keccak256(proof)`: the hash of the raw STARK proof bytes. It is also the name of the proof in the **Proof archive** |
| `publicData` | The ABI encoding below                                                                                               |
| `oldRoot`    | `currentRoot()` of the **Pool** when the **Leader** builds the result                                                |
| `newRoot`    | The root of the note tree after the 2 new commitments of the proof, in output order                                  |
| `nonce`      | `nonce()` of the **Pool** when the **Leader** builds the result                                                      |

`publicData` is `abi.encode(uint8 action, PrivateSendData data)`, with `action` 0 for a **Private send**:

```solidity
struct PrivateSendData {
    bytes[2] roots;
    bytes[2] nullifiers;
    bytes[2] commitments;
    address token;
    uint32 asset;
    uint256 fee;
    bytes32 memoHash;
    bytes[2] memos;
}
```

| Field         | Value                                                                                                                       |
| ------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `roots`       | The 2 roots of the statement (48 bytes each), one for each input. The 2 values are the same when the send has a dummy input |
| `nullifiers`  | The 2 nullifiers of the statement (48 bytes each)                                                                           |
| `commitments` | The 2 new note commitments of the statement (48 bytes each), in output order                                                |
| `token`       | The token of the notes. The **Pool** pays the **Network fee** in this token                                                 |
| `asset`       | The asset of the statement. It is the asset of `token` in the pool settings                                                 |
| `fee`         | The fee of the statement: the **Network fee** in base units                                                                 |
| `memoHash`    | The memo hash of the statement (see "Private send memo hash")                                                               |
| `memos`       | The memos of the 2 outputs, in output order (101 or 1317 bytes each)                                                        |

The first 32 bytes of `publicData` are `action`, and the next 32 bytes are `0x…40`, the offset of `data`. Other actions (for example an **Unshield**) use other values of `action` and their own struct.

With `publicData`, the chain ID and the **Pool** address, anyone can rebuild the library statement of the proof: the memo hash comes from the chain ID, the **Pool** and the 2 memos (see "Private send memo hash"), and the other fields come from `data`. Then the proof from the **Proof archive** must verify with `verifyTransfer` of `@orbinum/crypto` 0.3.1. The `proof` command of [`tools/reverify`](../tools/reverify/README.md) does this for a `transact` transaction, for a **Private send** and for an **Unshield**.

### What the Pool checks in transact

`transact(result, signatures)` accepts any sender. It checks a **Private send** result in this order, and each failed check reverts with the error in the table:

| Step | Check                                                                                                                                                         | Error                                              |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| 1    | `result.nonce` is `nonce()`. A late copy fails here at low cost (less than 10,000 gas in the **Pool**)                                                        | `WrongNonce(nonce, expected)`                      |
| 2    | `result.oldRoot` is `currentRoot()`                                                                                                                           | `WrongOldRoot()`                                   |
| 3    | `action` is 0 (a **Private send**). Action 1 is an **Unshield** (see "What the Pool checks in an unshield")                                                   | `UnknownAction(action)`                            |
| 4    | Each of `data.roots` is one of the last 100 roots of the **Pool** (`isRecentRoot`)                                                                            | `UnknownRoot(index)`                               |
| 5    | Each of `data.nullifiers` is a canonical digest (48 bytes) and is not spent. The second nullifier must not be the first one                                   | `InvalidNullifier(index)`, `SpentNullifier(index)` |
| 6    | `assetOf(data.token)` in the pool settings is `data.asset`, and it is not 0                                                                                   | `WrongAsset(token, asset, expected)`               |
| 7    | `data.memoHash` is `keccak256(domain ‖ keccak256(data.memos[0]) ‖ keccak256(data.memos[1]))`, with the domain of `block.chainid` and `address(this)`          | `WrongMemoHash(memoHash, expected)`                |
| 8    | `proofVerifier.verify(digest, signatures)` accepts the signed result digest, with `kind` `Transact`, `keccak256(publicData)` and the other fields of `result` | the errors of `CommitteeVerifier`                  |

Then it marks the 2 nullifiers spent, adds the 2 commitments as leaves and emits one `NotesCommitted` with `data.commitments`, `data.memos` and `result.newRoot` (the commitments and `newRoot` must be canonical digests). It stores `result.newRoot` as the current root, adds 1 to the nonce and pays `data.fee` of `data.token` to `msg.sender`: the sender of the transaction gets the **Network fee**. The fee leaves the **Pool**, so `totalValue()` goes down by `data.fee`. The **Pool** does not recompute `newRoot` or check the proof: the **Committee** signs them, and anyone can check them from the public data.

A **Pause** stops new **Shields** only. `transact` works during a **Pause**, so users can always move and spend their **Notes**. The asset check of step 6 uses `assetOf(token)`, the asset that the token got when it was listed, so `transact` also works for a token that the **Admin** removed.

A **Private send** with 2 handshake memos (1317 bytes each) and 3 signatures has less than 64,000 bytes of calldata (about 21,000), so it stays under the 64 KB limit of a transaction. `contracts/test/pool/CalldataSize.t.sol` checks this size.

The transaction shows only hashes, encrypted memos and the fee: the roots, the nullifiers and the commitments are digests, and the memos are encrypted. The sender, the receiver and the amounts of a **Private send** are not in it. The token transfer of the **Network fee** to the relayer is the only token transfer.

| Function                                                                 | Value                                                                                               |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `transact((bytes32,bytes,bytes,bytes,uint256) result, bytes signatures)` | Lands a signed `transact` result. `result` is `SignedResult`, the same struct as in `commitShields` |
| `nullifierSpent(bytes nullifier) view returns (bool)`                    | True when a `transact` has spent the nullifier                                                      |
| `privateSendMemoHash(bytes[2] memos) view returns (bytes32)`             | The memo hash of a **Private send** with these 2 memos, for this chain and this **Pool**            |

### Pool reads for the Verifier nodes

The **Verifier nodes** read these functions of the **Pool** for their checks:

| Function                                              | Value                                                                                                 |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `nonce() view returns (uint256)`                      | The nonce of the next result. It starts at 0 and goes up by 1 for each `commitShields` and `transact` |
| `currentRoot() view returns (bytes)`                  | The current root (see "Committed notes")                                                              |
| `nullifierSpent(bytes nullifier) view returns (bool)` | True when a `transact` has spent the nullifier (48 bytes)                                             |
| `settings() view returns (address)`                   | The pool settings. `assetOf(token)` is the asset that the token got when it was listed, or 0          |

A node checks the token of a statement with `assetOf(token)`, not with `poolSettings(token).asset`. So a token that the **Admin** removed (no new shields) can still be sent and unshielded.

The nodes take the note tree and the recent roots from the `NotesCommitted` logs of the **Pool**: `e_20`, then the `newRoot` of each event, the last 100 of them. These are the roots that `isRecentRoot(root)` accepts. A node uses its tree only when its root is `currentRoot()` at the block of the nonce read.

## Unshield memo hash

An **Unshield** proof (`orbinum/unshield/v1` of `@orbinum/crypto` 0.3.1) spends 1 **Note**. It has 2 free 32-byte public values: `recipient` and `memoHash`.

- `recipient` is the EVM address that gets the tokens, left-padded with zeros to 32 bytes (12 zero bytes, then the 20 address bytes).
- `memoHash` binds the chain, the **Pool**, the **App**, the max **App fee**, the token and the memo of the change note:

```
memoHash = keccak256("GhostBags.v1.unshield" ‖ domain ‖ appId ‖ maxAppFeeBps ‖ token ‖ keccak256(changeMemo))
```

| Field                   | Type      | Bytes | Value                                                                                     |
| ----------------------- | --------- | ----- | ----------------------------------------------------------------------------------------- |
| tag                     | `bytes21` | 21    | The UTF-8 text `GhostBags.v1.unshield`                                                    |
| `domain`                | `bytes32` | 32    | The proof chain domain of the chain ID and the **Pool**                                   |
| `appId`                 | `uint256` | 32    | The **App** of the **Unshield**, or 0 for no **App**                                      |
| `maxAppFeeBps`          | `uint16`  | 2     | The highest **App fee** that the user accepts, in basis points                            |
| `token`                 | `address` | 20    | The token of the note                                                                     |
| `keccak256(changeMemo)` | `bytes32` | 32    | The hash of the memo of the change note. It is `keccak256("")` when the whole note leaves |

The input is packed (`abi.encodePacked`), 139 bytes. The **Pool** computes `memoHash` from `block.chainid`, `address(this)` and the public data, so a changed App ID, max **App fee**, token or change memo reverts. The statement is the library JSON:

```json
{
  "air": "orbinum/unshield/v1",
  "root": "<96 hex>",
  "nullifier": "<96 hex>",
  "amount": "600000",
  "fee": "2000",
  "asset": 1,
  "changeCommitment": "<96 hex> or null",
  "recipient": "<64 hex>",
  "memoHash": "<64 hex>",
  "call": null
}
```

- The note value is `amount + fee + change`. `amount` is the public amount. The **Protocol fee** and the **App fee** come out of it.
- `fee` is the **Network fee** in base units. It goes to the sender of the `transact` transaction.
- `changeCommitment` is `null` when the whole note leaves (change 0). Then the change memo is empty.
- The proof hash of an **Unshield** is `keccak256(proof)`.

## Transact result of an unshield

An **Unshield** lands with the same `transact` function and the same signed result digest (`kind` `0x00`) as a **Private send**. `publicData` is `abi.encode(uint8 action, UnshieldData data)`, with `action` 1:

```solidity
struct UnshieldData {
    bytes root;
    bytes nullifier;
    uint256 amount;
    uint256 fee;
    address token;
    uint32 asset;
    bytes changeCommitment;
    address recipient;
    uint256 appId;
    uint16 maxAppFeeBps;
    bytes32 memoHash;
    bytes changeMemo;
}
```

| Field              | Value                                                                                        |
| ------------------ | -------------------------------------------------------------------------------------------- |
| `root`             | The root of the statement (48 bytes)                                                         |
| `nullifier`        | The nullifier of the statement (48 bytes)                                                    |
| `amount`           | The public amount of the statement                                                           |
| `fee`              | The **Network fee** of the statement                                                         |
| `token`, `asset`   | The token of the note and its asset in the pool settings                                     |
| `changeCommitment` | The change commitment of the statement (48 bytes), or empty bytes when the whole note leaves |
| `recipient`        | The address in the `recipient` word of the statement                                         |
| `appId`            | The **App** of the **Unshield**                                                              |
| `maxAppFeeBps`     | The max **App fee** of the user                                                              |
| `memoHash`         | The memo hash of the statement (see "Unshield memo hash")                                    |
| `changeMemo`       | The memo of the change note (101 or 1317 bytes), or empty bytes when the whole note leaves   |

`oldRoot` is `currentRoot()`. `newRoot` is the root after the change commitment, or `oldRoot` when there is no change note. With `publicData`, the chain ID and the **Pool** address, anyone can rebuild the library statement (`unshieldStatement` in `@ghostbags/crypto`) and check the proof from the **Proof archive** with `verifyUnshield` of `@orbinum/crypto` 0.3.1.

### What the Pool checks in an unshield

After steps 1 and 2 of "What the Pool checks in transact", an **Unshield** result is checked in this order:

| Step | Check                                                                                                                                     | Error                                      |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| 3    | `action` is 1                                                                                                                             | `UnknownAction(action)`                    |
| 4    | `data.root` is one of the last 100 roots of the **Pool**                                                                                  | `UnknownRoot(0)`                           |
| 5    | `data.nullifier` is a canonical digest and is not spent                                                                                   | `InvalidNullifier(0)`, `SpentNullifier(0)` |
| 6    | `assetOf(data.token)` is `data.asset`, and it is not 0                                                                                    | `WrongAsset(token, asset, expected)`       |
| 7    | `data.memoHash` is `unshieldMemoHash(data.appId, data.maxAppFeeBps, data.token, data.changeMemo)` for `block.chainid` and `address(this)` | `WrongMemoHash(memoHash, expected)`        |
| 8    | With no change commitment, `data.changeMemo` is empty and `result.newRoot` is `result.oldRoot`                                            | `UnexpectedChangeMemo()`, `WrongNewRoot()` |
| 9    | The **App fee** of `data.appId` now (in `GhostPass`) is at most `data.maxAppFeeBps`                                                       | `AppFeeTooHigh(appFeeBps, maxAppFeeBps)`   |
| 10   | `proofVerifier.verify(digest, signatures)` accepts the signed result digest                                                               | the errors of `CommitteeVerifier`          |

Then the **Pool** marks the nullifier spent, adds 1 to the nonce, and adds the change commitment as a leaf with one `NotesCommitted` (only when there is a change note). It takes `data.amount + data.fee` from `totalValue()` and pays, all in `data.token`:

| To                                              | Amount                                               | Event                                                            |
| ----------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------- |
| The protocol fee recipient of the pool settings | **Protocol fee** = `amount * protocolFeeBps / 10000` | `ProtocolFeePaid(token, feeRecipient, amount)`                   |
| The fee recipient of the **App** in `GhostPass` | **App fee** = `amount * appFeeBps / 10000`           | `AppFeePaid(appId, token, feeRecipient, amount)`                 |
| `data.recipient`                                | `amount - protocolFee - appFee`                      | `Unshielded(nullifierHash, recipient, token, amount, netAmount)` |
| `msg.sender`                                    | `data.fee` (the **Network fee**)                     |                                                                  |

`protocolFeeBps` is the rate of the pool settings when the result lands. A fee of 0 pays nothing and emits no fee event. `AppFeePaid` has the same form as for a **Shield**, so the earnings of an **App** include its **Unshield** fees. `nullifierHash` is `keccak256(nullifier)`. The recipient needs no gas: the relayer sends the transaction. If a token transfer reverts, the whole `transact` reverts and the nullifier stays unspent. The **Verifier nodes** check the transfers before they sign, so the **Committee** drops such a result (see "Verify route"). An **Unshield** works during a **Pause**.

| Function                                                                                                       | Value                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `unshieldMemoHash(uint256 appId, uint16 maxAppFeeBps, address token, bytes changeMemo) view returns (bytes32)` | The memo hash of an **Unshield**, for this chain and this **Pool**                                                        |
| `quoteUnshield(address token, uint256 amount, uint256 appId) view returns (UnshieldQuote)`                     | `{ protocolFeeBps, appFeeBps, protocolFee, appFee, netAmount, protocolFeeRecipient, appFeeRecipient }` with the rates now |

## Committee signatures

The **Committee** has 3 **Verifier nodes**, numbered 1, 2 and 3. Each node has an ML-DSA-65 key. `GhostAdmin` stores `keyHash = keccak256(publicKey)` for each node, and `CommitteeVerifier` reads the 3 key hashes from it (`ICommitteeKeys.committeeKeyHashes()`) in each call. So a change of the **Committee** keys waits 48 hours (see [Admin](#admin)). It accepts a signed result only with valid signatures of at least 2 different nodes over the 32-byte digest.

`IProofVerifier.verify(bytes32 digest, bytes signatures)` reverts if the signatures are not valid, and returns nothing if they are valid. `signatures` is the ABI encoding of an array of entries:

```solidity
struct CommitteeSignature {
    uint8 node;
    bytes publicKey;
    bytes signature;
}

bytes memory signatures = abi.encode(entries);
```

| Field       | Type    | Bytes | Value                                                         |
| ----------- | ------- | ----- | ------------------------------------------------------------- |
| `node`      | `uint8` | 1     | The node number: 1, 2 or 3                                    |
| `publicKey` | `bytes` | 1952  | The ML-DSA-65 public key of the node                          |
| `signature` | `bytes` | 3309  | The ML-DSA-65 signature (FIPS 204, empty context) of `digest` |

The rules, in the order that `CommitteeVerifier` checks them:

1. The array has 2 or 3 entries. Fewer entries revert with `NotEnoughSignatures(count, 2)`.
2. For each entry: the node is 1, 2 or 3 (else `UnknownNode(node)`), and it is larger than the node of the entry before it (else `NodesNotAscending(node)`). So each node signs at most one time.
3. `keccak256(publicKey)` is the stored key hash of the node (else `WrongPublicKey(node)`).
4. The ML-DSA-65 precompile at `0x786c617965720000000000000000000000000100` returns the 32-byte word 1 for `publicKey ‖ signature ‖ digest` (else `InvalidSignature(node)`).

All entries must be valid. A third entry that is not valid makes the call revert, also when 2 entries are valid. `GhostAdmin` keeps the 3 key hashes different and not zero, so 2 valid entries always come from 2 different keys.

On X Layer testnet, a call with 2 signatures uses about 452,000 gas, and most of it is for the 10.5 KB of calldata. A call with 3 signatures uses about 666,000 gas.

The `signatures` command of [`tools/reverify`](../tools/reverify/README.md) checks each signature of a landed result with the precompile, at the block of the transaction.

## App registration digest

An **Integrator** registers an **App** with `GhostPass.registerApp(appName, feeRecipient, feeBps, publicKey, signature)`. `signature` is an ML-DSA-65 signature of this 32-byte digest by the App key `publicKey`:

```
digest = keccak256(
  "GhostBags.v1.registerApp" ‖ keccak256("GhostBags.v1" ‖ chainId ‖ ghostPass) ‖ holder ‖ keccak256(appName) ‖ feeRecipient ‖ feeBps ‖ nonce
)
```

| Field                                             | Type      | Bytes | Value                                                                                                        |
| ------------------------------------------------- | --------- | ----- | ------------------------------------------------------------------------------------------------------------ |
| tag                                               | `bytes24` | 24    | The ASCII text `GhostBags.v1.registerApp`                                                                    |
| `keccak256("GhostBags.v1" ‖ chainId ‖ ghostPass)` | `bytes32` | 32    | The domain of the `GhostPass` contract. It is the proof chain domain with the `GhostPass` address as `pool`. |
| `holder`                                          | `address` | 20    | The account that sends `registerApp`. It gets the **GhostPass**.                                             |
| `keccak256(appName)`                              | `bytes32` | 32    | The hash of the UTF-8 bytes of the App name                                                                  |
| `feeRecipient`                                    | `address` | 20    | The account that gets the **App fee**                                                                        |
| `feeBps`                                          | `uint16`  | 2     | The **App fee** in basis points                                                                              |
| `nonce`                                           | `uint256` | 32    | Always `0` for a registration                                                                                |

The input is 162 bytes. `GhostPass` computes the digest with `block.chainid`, `address(this)` and `msg.sender`, so a signature is good for one chain, one `GhostPass` and one holder. Another account cannot send a copy of the transaction to take the **GhostPass**.

`registerApp` checks, in this order:

1. `feeBps` is at most 30, else `FeeTooHigh(feeBps, 30)`.
2. `feeRecipient` is not the zero address, else `ZeroFeeRecipient()`.
3. No **App** has this public key, else `PublicKeyAlreadyRegistered(appId)`. One App key registers one **App**.
4. The ML-DSA-65 precompile returns the 32-byte word 1 for `publicKey ‖ signature ‖ digest`, else `InvalidSignature()`. A public key that is not 1952 bytes or a signature that is not 3309 bytes also gives `InvalidSignature()`.

Then `GhostPass` stores the name, the fee recipient, the fee, `keccak256(publicKey)` and the nonce 1, and mints the **GhostPass** to the holder with the next App ID (the first is 1). It emits `Transfer(0, holder, appId)`, `Locked(appId)` (ERC-5192) and `AppRegistered(appId, holder, feeRecipient, feeBps, publicKeyHash, name)`. Each later change to the **App** signs the next nonce, starting at 1.

The **GhostPass** is soulbound: `transferFrom`, `safeTransferFrom`, `approve` and `setApprovalForAll` revert with `Soulbound()`, and `locked(appId)` is always true. The holder has no other rights.

## App changes

The App key of an **App** changes its fee recipient and its **App fee** with `GhostPass.changeApp(appId, nonce, feeRecipient, feeBps, publicKey, signature)`. `signature` is an ML-DSA-65 signature of this 32-byte digest by the App key `publicKey`:

```
digest = keccak256(
  "GhostBags.v1.changeApp" ‖ keccak256("GhostBags.v1" ‖ chainId ‖ ghostPass) ‖ appId ‖ feeRecipient ‖ feeBps ‖ nonce
)
```

| Field                                             | Type      | Bytes | Value                                                                                                 |
| ------------------------------------------------- | --------- | ----- | ----------------------------------------------------------------------------------------------------- |
| tag                                               | `bytes22` | 22    | The ASCII text `GhostBags.v1.changeApp`                                                               |
| `keccak256("GhostBags.v1" ‖ chainId ‖ ghostPass)` | `bytes32` | 32    | The domain of the `GhostPass` contract, the same as in the App registration digest                    |
| `appId`                                           | `uint256` | 32    | The App ID                                                                                            |
| `feeRecipient`                                    | `address` | 20    | The new fee recipient. Sign the current one to keep it.                                               |
| `feeBps`                                          | `uint16`  | 2     | The new **App fee** in basis points. Sign the current one to keep it.                                 |
| `nonce`                                           | `uint256` | 32    | The nonce that `GhostPass` stores for the **App** now: 1 after the registration, +1 after each change |

The input is 140 bytes. The digest has no sender, so any account can send a signed change. The holder of the **GhostPass** has no extra rights: a change without a good signature of the App key reverts, also when the holder sends it.

`changeApp` checks, in this order:

1. The **App** exists, else `UnknownApp(appId)`.
2. `nonce` is the stored nonce, else `WrongNonce(appId, nonce, expectedNonce)`. A change works one time, so a replay reverts.
3. `feeBps` is at most 30, else `FeeTooHigh(feeBps, 30)`.
4. `feeRecipient` is not the zero address, else `ZeroFeeRecipient()`.
5. `keccak256(publicKey)` is the stored App key hash, else `WrongAppKey(appId)`.
6. The ML-DSA-65 precompile returns the 32-byte word 1 for `publicKey ‖ signature ‖ digest`, else `InvalidSignature()`.

Then `GhostPass` adds 1 to the nonce and sets the fee recipient at once. The new fee takes effect as follows, where the current fee is the fee that `app(appId)` returns now:

- A fee that is not higher than the current fee takes effect at once. It also cancels a pending fee increase.
- A higher fee is a pending fee increase. It takes effect 24 hours after the change (`FEE_INCREASE_DELAY`). Until then, `app(appId)` returns the current fee, so a **Shield** in that time records the current fee. A new increase replaces a pending one and starts the 24 hours again. A change that signs the same fee as the pending increase keeps its time, so a change of only the fee recipient does not move the increase.

It emits `AppChanged(uint256 indexed appId, uint64 nonce, address feeRecipient, uint16 feeBps, uint64 feeEffectiveAt)`, where `nonce` is the signed nonce and `feeEffectiveAt` is the time (Unix seconds) at which `feeBps` takes effect. It is the block time for a fee that takes effect at once.

| Read                                               | Returns                                                                                                                                        |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `app(appId)`                                       | `App { name, feeRecipient, feeBps, nonce, publicKeyHash }`. `feeBps` is the fee that takes effect now, with a pending increase after its time. |
| `pendingFeeIncrease(appId)`                        | `PendingFeeIncrease { feeBps, effectiveAt }` of an increase that is not in effect yet, or `{ 0, 0 }` when there is none                        |
| `changeDigest(appId, feeRecipient, feeBps, nonce)` | The digest that the App key signs                                                                                                              |

### App earnings

The earnings of an **App** are the sum of the `amount` of the `AppFeePaid(appId, token, feeRecipient, amount)` events of the `GhostPool` for that `appId`, for each token. `appId` and `token` are indexed, so a reader asks the chain only for the logs of one **App**. The events have no user address. An **Approval** emits one `AppFeePaid` for each batch. The **App fee** of an **Unshield** uses the same event, so this read also counts it.

## GhostAccount

A **GhostAccount** is a public account that only one ML-DSA-65 key controls. It holds tokens and OKB like any address, and it calls other contracts with one function, `execute(call, nonce, signature)`. Any account can send the `execute` transaction and pay its gas.

### Account key

The account key with number `n` comes from the **Bag seed**, in the same 2 steps as an App key (see the `app-keys` suite in [`test-vectors.md`](test-vectors.md)), with another label:

1. `seed = HKDF-SHA-512(ikm = bagSeed, salt = "GhostBags.v1", info = "ghostbags/account/mldsa/{n}", length = 32)`. `n` is a whole number from 0 to 4294967295.
2. `(publicKey, secretKey) = ML-DSA-65.KeyGen(seed)`.

A restore from the 24 words gives the same account keys, so the same **GhostAccount** addresses.

### Address

`GhostAccountFactory` deploys each **GhostAccount** with CREATE2. The salt is `publicKeyHash = keccak256(publicKey)`, and the init code is the `GhostAccount` creation code followed by `abi.encode(publicKeyHash)`:

```
address = last 20 bytes of keccak256(0xff ‖ factory ‖ publicKeyHash ‖ keccak256(creationCode ‖ abi.encode(publicKeyHash)))
```

- `accountAddress(publicKeyHash)` returns the address, and `accountInitCodeHash(publicKeyHash)` returns the init code hash. The address is known before the account exists, so an **Unshield** can pay it first.
- `deploy(publicKeyHash)` deploys the account at that address and emits `AccountDeployed(account, publicKeyHash)`. Any account can call it. A second call reverts with `AccountAlreadyDeployed(account)`.
- Tokens and OKB sent to the address before the deploy stay there, and the account can spend them after the deploy.

### Execute digest

```
digest = keccak256(
  "GhostBags.v1.execute" ‖ keccak256("GhostBags.v1" ‖ chainId ‖ account) ‖ to ‖ value ‖ keccak256(data) ‖ nonce
)
```

| Field                                           | Type      | Bytes | Value                                                                                          |
| ----------------------------------------------- | --------- | ----- | ---------------------------------------------------------------------------------------------- |
| tag                                             | `bytes20` | 20    | The ASCII text `GhostBags.v1.execute`                                                          |
| `keccak256("GhostBags.v1" ‖ chainId ‖ account)` | `bytes32` | 32    | The domain of the **GhostAccount**. It is the proof chain domain with the account as `pool`.   |
| `to`                                            | `address` | 20    | The contract or account that the **GhostAccount** calls                                        |
| `value`                                         | `uint256` | 32    | The OKB (wei) that the call sends                                                              |
| `keccak256(data)`                               | `bytes32` | 32    | The hash of the call data. Empty call data hashes the empty byte string.                       |
| `nonce`                                         | `uint256` | 32    | The nonce of the account. The first call signs 0, and each call that lands adds 1 (`nonce()`). |

The input is 168 bytes. `executeDigest(call, nonce)` returns the digest. The account computes it with `block.chainid` and `address(this)`, so a signature is good for one chain, one account and one nonce.

### Execute

`call` is the struct `AccountCall { address to; uint256 value; bytes data; }`. `signature` is `abi.encode(bytes publicKey, bytes mlDsaSignature)`: the account stores only `publicKeyHash`, so each call carries the public key. `execute` checks, in this order:

1. `nonce` is the account nonce, else `WrongNonce(given, expected)`. A replayed call reverts here.
2. `keccak256(publicKey)` is `publicKeyHash`, else `WrongPublicKey(given, expected)`.
3. The ML-DSA-65 precompile returns the 32-byte word 1 for `publicKey ‖ mlDsaSignature ‖ digest`, else `InvalidSignature()`. A call with another `to`, `value`, `data` or nonce than the signed one gives `InvalidSignature()`.

Then the account adds 1 to its nonce, emits `Executed(nonce, to, value, keccak256(data))`, and calls `to` with `value` and `data`. If the call reverts, `execute` reverts with `CallFailed(returnData)`, and the nonce does not change. `execute` returns the return data of the call.

## Ghost address and key bundle

A **Bag** gets paid at its **Ghost address**. The address commits to the **Key bundle**, the public keys that a sender needs. `@orbinum/crypto` 0.3.1 defines both (`accountAddress(seed, 0)`).

```
keyBundle   = version ‖ owner ‖ xWingPublicKey                              1265 bytes
addressHash = SHA3-256(0x12 ‖ "orbinum/v1/address" ‖ keyBundle)              32 bytes
ghostAddress = bech32m("gb", 0x01 ‖ addressHash)                              62 characters
commitment  = keccak256(keyBundle)                                           32 bytes
```

| Field            | Bytes | Value                                                                                       |
| ---------------- | ----- | ------------------------------------------------------------------------------------------- |
| `version`        | 1     | `0x01`                                                                                      |
| `owner`          | 48    | The owner digest of the **Bag** (12 little-endian 32-bit words, each below 2^31 - 2^24 + 1) |
| `xWingPublicKey` | 1216  | The X-Wing public key for memos: ML-KEM-768 (1184 bytes) ‖ X25519 (32 bytes)                |
| `0x12`           | 1     | The length of the label (18)                                                                |
| label            | 18    | The ASCII text `orbinum/v1/address`                                                         |

- SHA3-256 is FIPS 202 SHA3-256. It is not the Keccak-256 of Ethereum: the padding is different.
- The bech32m payload is 33 bytes: the version byte `0x01` and `addressHash`. The library encodes the same payload with the prefix `orbpq` (`orbpq1…`, 65 characters). The 2 forms have the same data words and differ only in the prefix and the checksum. Memo functions of the library (for example `sealHandshake`) take only the `orbpq1` form, so convert a `gb1` address before the call.
- The bech32m checksum finds every change of 1 character. A reader accepts all lower-case or all upper-case text and writes lower case.
- A sender checks a **Key bundle** before it pays: the bundle is 1265 bytes, starts with `0x01`, has a canonical `owner`, and its `addressHash` is the hash in the **Ghost address**.
- `GhostDirectory` stores `commitment`, the Keccak-256 of the bundle, because the EVM has no SHA3-256. It emits the full bundle. A reader checks the bundle against the address (SHA3-256) and against the stored `commitment` (Keccak-256).

In code:

- TypeScript (`@ghostbags/crypto`): `ghostAddressOf(keyBundle)`, `parseGhostAddress(address)`, `toOrbinumAddress(ghostAddress)`, `fromOrbinumAddress(orbinumAddress)`, `parseKeyBundle(keyBundle)`, `checkKeyBundle({ ghostAddress, keyBundle })`, `keyBundleAddressHash(keyBundle)` and `keyBundleCommitment(keyBundle)`. `openBag(seed)` gives the **Bag** with its `ghostAddress` and `keyBundle`.
- Solidity (`contracts/src/lib/BundleCommitment.sol`): `BundleCommitment.commitment(keyBundle)`.

### GhostDirectory

A **Bag** publishes its **Key bundle** with `GhostDirectory.registerBundle(keyBundle)`. Anyone can send it, and it costs about 77,000 gas.

| Item                                                                     | Value                                                                             |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `registerBundle(bytes keyBundle) returns (bytes32)`                      | Checks the bundle, stores its `commitment` with the current block, and returns it |
| `registeredBlock(bytes32 commitment) view returns (uint256)`             | The block in which the bundle was registered, or 0 if it is not registered        |
| `event BundleRegistered(bytes32 indexed commitment, bytes keyBundle)`    | The full 1265-byte bundle, so an indexer can serve it                             |
| `error BundleAlreadyRegistered(bytes32 commitment, uint256 blockNumber)` | The bundle is already registered                                                  |

`registerBundle` reverts with `InvalidKeyBundleLength(length)` or `UnsupportedKeyBundleVersion(version)` (from `BundleCommitment.commitment`) before it stores anything.

The directory stores each `commitment` one time. The **Ghost address** is a hash of the bundle, so one address has one bundle, and a second registration of the same address reverts. The contract cannot compute the SHA3-256 `addressHash`, so it does not take an address as input. For this reason, nobody can register another bundle under an address and block its owner: a different bundle has a different address.

A sender gets a bundle in 3 steps (`getBundle` in the SDK does all of them):

1. Ask an **Indexer** for `GET /bundle/{ghostAddress}` (see "Indexer routes").
2. Check the bundle against the address (`checkKeyBundle`). A bad **Indexer** cannot give a bundle for an address that it does not match.
3. Check that `registeredBlock(keccak256(keyBundle))` is not 0. This shows that the bundle is on the chain.

## Shield

A user shields tokens with `GhostPool.shield(token, amount, hiddenOwner, appId, maxAppFeeBps, memo)`. The **Pool** takes `amount` base units of `token` from the sender with `transferFrom` (the sender approves the **Pool** first), records the **Protocol fee** and **App fee** rates of that moment, and puts the **Shield** in the **Shield queue**. It returns the new shield ID. The first shield ID is 1.

| Parameter      | Type      | Value                                                                                                          |
| -------------- | --------- | -------------------------------------------------------------------------------------------------------------- |
| `token`        | `address` | An **Approved token**                                                                                          |
| `amount`       | `uint256` | The amount in base units, before fees                                                                          |
| `hiddenOwner`  | `bytes`   | 48 bytes: `hiddenOwner(owner, blinding)` of `@orbinum/crypto`, the owner of the **Bag** with a random blinding |
| `appId`        | `uint256` | The App ID of the **App**, or 0 for no **App**                                                                 |
| `maxAppFeeBps` | `uint16`  | The highest **App fee** in basis points that the user accepts                                                  |
| `memo`         | `bytes`   | 101 bytes: the tagged memo of the note (see below)                                                             |

`shield` checks, in this order:

1. New shields are not paused, else `ShieldsPaused()`.
2. `token` is an **Approved token**, else `TokenNotApproved(token)`.
3. `amount` is at least the minimum, else `ShieldTooSmall(amount, minShield)`.
4. `amount` is at most the per-shield cap, else `ShieldTooLarge(amount, maxShield)`.
5. `totalValue + amount` is at most the pool cap, else `PoolCapExceeded(totalValue, amount, poolCap)`. `totalValue` is the sum of the amounts that the **Pool** holds.
6. The **App fee** is the `feeBps` that `GhostPass.app(appId)` returns now (see App changes), or 0 when `appId` is 0. An unknown App reverts with `UnknownApp(appId)` from `GhostPass`.
7. The **App fee** is at most `maxAppFeeBps`, else `AppFeeTooHigh(appFeeBps, maxAppFeeBps)`.
8. `hiddenOwner` is 48 bytes, and each of its 12 little-endian 32-bit words is smaller than the KoalaBear prime 2,130,706,433, else `InvalidHiddenOwner()`.
9. `memo` is 101 bytes, else `InvalidMemoLength(length)`, and its first byte is `0x11`, else `InvalidMemoFormat(format)`. The **Pool** checks nothing else in the memo.
10. The token transfer succeeds, else `TokenTransferFailed(token)`, and the **Pool** balance grows by exactly `amount`, else `TokenAmountMismatch(amount, received)`. So a token that takes a fee on transfers cannot shield.

The fees round down:

```
protocolFee = amount × protocolFeeBps / 10000
appFee      = amount × appFeeBps / 10000
netAmount   = amount − protocolFee − appFee
```

The **Shield** keeps the 2 rates. A fee change after `shield` does not change them.

### Shield memo

The memo is a tagged memo of `@orbinum/crypto` (`sealTagged`) in the self channel of the **Bag** (`selfChannel(bagSeed, 0)`). It holds the note `{ value: netAmount, asset, blinding }`, with the same blinding as `hiddenOwner`. A restore from the **Bag seed** opens it with `openTagged`, so the **Bag** finds the **Note** again.

```
memo = 0x11 ‖ tag (16 bytes) ‖ ciphertext (84 bytes)
```

The self channel numbers its messages from 1. The key and the tag of a message come from the channel and the number, so a **Bag** must never use a number twice. The SDK reads the memos of all `ShieldQueued` events of the **Pool** and takes the first number whose tag no memo has, from the next self-channel number of the **Bag** state when it has one (change notes of a **Private send** use self-channel numbers too, see "Payment memos"). Two shields of one **Bag** that are prepared at the same time can get the same number, so prepare the next shield after the last one is in a block.

The note commitment of the **Shield** is `commitmentFromHidden(netAmount, asset, hiddenOwner)`. The **Committee** computes it from the event.

### Shield event and reads

```solidity
event ShieldQueued(
    uint256 indexed shieldId,
    address indexed depositor,
    address indexed token,
    uint256 amount,
    uint256 appId,
    ShieldQuote quote,
    bytes hiddenOwner,
    bytes memo
);

struct ShieldQuote {
    uint32 asset;
    uint16 protocolFeeBps;
    uint16 appFeeBps;
    uint256 protocolFee;
    uint256 appFee;
    uint256 netAmount;
}
```

| Function                                       | Value                                                                                                                                                                                                                            |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `quoteShield(token, amount, appId)`            | The `ShieldQuote` that `shield` would record now. It makes checks 1 to 6 with the same errors.                                                                                                                                   |
| `getShield(shieldId)`                          | `Shield { depositor, queuedAt, status, protocolFeeBps, appFeeBps, token, amount, asset, appId }`. `status` is 1 queued, 2 approved, 3 rejected, 4 refunded or 5 committed. An unknown ID reverts with `UnknownShield(shieldId)`. |
| `shieldCount()`                                | The number of shields                                                                                                                                                                                                            |
| `totalValue()`                                 | The sum of the amounts that the **Pool** holds, in base units                                                                                                                                                                    |
| `settings()`, `ghostPass()`, `proofVerifier()` | The addresses of the pool settings, `GhostPass` and the `IProofVerifier`                                                                                                                                                         |

### Pool settings

`GhostPool` reads all its settings with one call for each shield: `IPoolSettings.poolSettings(token)` returns `PoolSettings { shieldsPaused, asset, protocolFeeBps, minShield, maxShield, poolCap }`. `asset` is 0 for a token that is not approved. `IPoolSettings.assetOf(token)` returns the asset that the token got when it was listed, also after a removal, or 0 for a token that was never listed.

For the **Screener**, it reads `IPoolSettings.screeningSettings()` one time for each batch and each refund. It returns `ScreeningSettings { screenerKeyHash, refundDelay, protocolFeeRecipient }`. `screenerKeyHash` is `keccak256` of the ML-DSA-65 public key of the **Screener** (1952 bytes). `refundDelay` is the wait in seconds before a **Refund** with no decision. `protocolFeeRecipient` gets the **Protocol fee** of each **Approval**. A new **Screener** key needs only a new value from this call.

The deployed pools read their settings from `GhostAdmin` (see [Admin](#admin)). `FixedPoolSettings` is a settings contract for tests and local chains: it takes all values at deploy, and nobody can change them. Both give the asset numbers 1, 2, … in the order of the token list, and both refuse a minimum of 0, a minimum above the per-shield cap, a per-shield cap above the pool cap, a **Protocol fee** above 100 basis points, an empty token list, a token address with no code, a token that is in the list 2 times, a zero `screenerKeyHash`, a zero `protocolFeeRecipient`, and a `refundDelay` of 0 or more than 24 hours. `GhostAdmin` also refuses a per-shield cap above 10,000 units (`10_000e6`, `MAX_SHIELD_CEILING`) and a pool cap above 1,000,000 units (`1_000_000e6`, `POOL_CAP_CEILING`), so no value can turn a cap off.

All **Approved tokens** are USD stablecoins with 6 decimals, so the caps in base units are USD × 10^6 and `totalValue` is in USD × 10^6 for all tokens together. The deploy script refuses a token with other decimals. After the deploy, `GhostAdmin` refuses it too: a `SetToken` approval of a token whose `decimals()` is not 6 reverts with `InvalidTokenDecimals(token)` when it runs. Each deploy uses these values:

| Setting          | Base units    | Value     |
| ---------------- | ------------- | --------- |
| `minShield`      | 100,000       | 0.1       |
| `maxShield`      | 100,000,000   | 100       |
| `poolCap`        | 5,000,000,000 | 5,000 USD |
| `protocolFeeBps` | 10            | 0.10%     |
| `refundDelay`    | 86,400 s      | 24 hours  |

The deploy script reads the **Screener** public key from `contracts/config/screener/<chainId>.json` (`{ chainId, publicKey, keyHash }`). It checks that `keyHash` is `keccak256(publicKey)` and that `chainId` is the chain of the deploy. `vp run @ghostbags/crypto#screener-key <local|testnet|mainnet>` writes the file from the seed in `TESTNET_SCREENER_MLDSA_KEY` or `MAINNET_SCREENER_MLDSA_KEY` (a 0x-prefixed 32-byte seed for `ml_dsa65.keygen`), and it prints only the key hash. `local` uses the public test seed `0x21` × 32 of the `screening-batches` vectors. The deploy script reads the `protocolFeeRecipient` from `contracts/config/fees/<chainId>.json` (`{ chainId, protocolFeeRecipient }`).

## Screening

The **Screener** decides the **Shields** in the **Shield queue** in batches. It signs one ML-DSA-65 signature for each batch. Any account can send the batch to the **Pool**:

```solidity
function approve(uint256[] calldata batch, bytes calldata signature) external;
function reject(uint256[] calldata batch, bytes calldata signature) external;
function refund(uint256 shieldId) external;
```

`batch` is a list of shield IDs. `signature` is `abi.encode(bytes publicKey, bytes mlDsaSignature)`: the public key of the **Screener** (1952 bytes) and its signature (3309 bytes) over the 32-byte screening digest.

Every transaction stays under 64 KB. The **Screener** puts at most 500 shield IDs in one batch, so an `approve` or `reject` call has less than 64,000 bytes of calldata (about 22,000). `contracts/test/pool/CalldataSize.t.sol` checks this size.

### Screening digest

```
domain   = keccak256("GhostBags.v1" ‖ chainId ‖ pool)
digest   = keccak256("GhostBags.v1.screen" ‖ domain ‖ decision ‖ keccak256(shieldId_1 ‖ … ‖ shieldId_n))
```

| Field      | Bytes | Value                                                                             |
| ---------- | ----- | --------------------------------------------------------------------------------- |
| tag        | 19    | The UTF-8 text `GhostBags.v1.screen`                                              |
| `domain`   | 32    | The proof chain domain of the **Pool**                                            |
| `decision` | 1     | `0x01` for an **Approval**, `0x02` for a **Reject**                               |
| IDs hash   | 32    | `keccak256` of the shield IDs, each one a 32-byte big-endian word, in batch order |

The **Pool** recomputes the digest with `block.chainid` and its own address, so a signature works only for one decision, one batch and one **Pool**. `screeningDigest(decision, batch)` returns it (`decision` 1 is approve, 2 is reject).

### Checks

`approve` and `reject` check, in this order:

1. `batch` is not empty, else `EmptyBatch()`.
2. `keccak256(publicKey)` is the `screenerKeyHash` of the settings, else `WrongScreenerKey(keyHash)`.
3. The ML-DSA-65 precompile accepts the signature over the digest, else `InvalidScreenerSignature()`.
4. Each shield ID is known, else `UnknownShield(shieldId)`, and its **Shield** is queued, else `ShieldNotQueued(shieldId, status)`. So a shield ID that is 2 times in a batch reverts.
5. `approve` only: all **Shields** of the batch have the same token and the same `appId` as the first one, else `MixedBatch(shieldId)`. The **Screener** makes one batch for each token and App.

A failed check reverts the whole batch. A replay of a batch reverts at check 4, because a decision changes the status only one time. The **Screener** can decide a queued **Shield** also after the refund delay, if no **Refund** came first.

### Approval

An **Approval** marks each **Shield** approved and pays the fees that the **Shield** recorded at `shield` time. For each **Shield**, `protocolFee = amount × protocolFeeBps / 10000` and `appFee = amount × appFeeBps / 10000` (rounded down). The **Pool** adds them up for the batch, sends the **Protocol fee** to `protocolFeeRecipient` and the **App fee** to the fee recipient that the App has in `GhostPass` at that moment. `totalValue` goes down by the fees, so it stays the amount that the **Pool** holds. The `netAmount` of each **Shield** stays in the **Pool** for its **Note**.

### Refund

`refund(shieldId)` sends the full `amount` back to the depositor, with no fee. Only the depositor can call it, else `NotDepositor(shieldId, caller)`. It works:

- at once after a **Reject**, or
- when the **Shield** is still queued and `block.timestamp ≥ queuedAt + refundDelay` (24 hours), else `RefundNotAvailable(shieldId, availableAt)`.

An approved, refunded or committed **Shield** reverts with `ShieldNotRefundable(shieldId, status)`. An unknown ID reverts with `UnknownShield(shieldId)`. `totalValue` goes down by `amount`.

### Screening events

```solidity
event ShieldApproved(uint256 indexed shieldId);
event ShieldRejected(uint256 indexed shieldId);
event ShieldRefunded(uint256 indexed shieldId, address indexed depositor, address indexed token, uint256 amount);
event ProtocolFeePaid(address indexed token, address feeRecipient, uint256 amount);
event AppFeePaid(uint256 indexed appId, address indexed token, address feeRecipient, uint256 amount);
```

An **Approval** emits `ShieldApproved` for each **Shield**, then one `ProtocolFeePaid` and one `AppFeePaid` for the batch, with the sums. A fee of 0 emits no fee event. The fee events have no user address, so the earnings of an App are the sum of the `amount` of its `AppFeePaid` events for each token.

## Commit shields

The **Committee** turns approved **Shields** into **Notes** with a signed `commitShields` result. Any account can send it. The **Relayer** sends it, and it pays no fee.

```solidity
struct SignedResult {
    bytes32 proofHash;
    bytes publicData;
    bytes oldRoot;
    bytes newRoot;
    uint256 nonce;
}

function commitShields(SignedResult calldata result, bytes calldata signatures) external;
```

`signatures` is the committee signature array of [Committee signatures](#committee-signatures). A `transact` result uses the same `SignedResult` struct with its own `publicData`.

A result has at most 64 **Shields**. With 3 signatures, such a call has less than 64,000 bytes of calldata (about 40,000), so it stays under the 64 KB limit of a transaction. `contracts/test/pool/CalldataSize.t.sol` checks this size.

### Result fields

| Field        | Value                                                                                                                                                                                                             |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`       | `commitShields` (`0x01` in the signed result digest). It is not in the struct: the **Pool** function gives it                                                                                                     |
| `proofHash`  | `keccak256(shieldId_1 ‖ … ‖ shieldId_n)`, each shield ID a 32-byte big-endian word, in result order. No proof is behind this kind. The field keeps its name because both result kinds sign the same digest layout |
| `publicData` | `abi.encode(uint256[] shieldIds, bytes[] commitments, bytes[] memos)`                                                                                                                                             |
| `oldRoot`    | The current root of the **Pool** before the result                                                                                                                                                                |
| `newRoot`    | The root after the commitments are added as leaves, from leaf `noteCount()`                                                                                                                                       |
| `nonce`      | The current **Pool** nonce, `nonce()`                                                                                                                                                                             |

For each `shieldIds[i]`, `commitments[i]` is the note commitment of the **Shield**, and `memos[i]` is its memo. All 3 come from the `ShieldQueued` event of the **Shield** (see [Shield event and reads](#shield-event-and-reads)):

```
commitment = commitmentFromHidden(quote.netAmount, quote.asset, hiddenOwner)
```

`commitmentFromHidden` is the function of `@orbinum/crypto` 0.3.1, with the amount as a decimal string and `hiddenOwner` as 96 hex digits. So the **Note** has the net amount after the fees. Anybody can recompute every commitment and every root from the `ShieldQueued` and `ShieldCommitted` events alone, and check them against `NotesCommitted` and `currentRoot()`. The `commit-shields` test vectors have worked examples.

`commitShields` does not read the token settings. So an approved **Shield** of a token that the **Admin** removed later still becomes a **Note**.

### Checks

`commitShields` checks, in this order:

1. `result.nonce` is `nonce()`, else `WrongNonce(nonce, expected)`. A late copy of a result that landed reverts here, before any signature check, so it costs little gas (less than 10,000 gas in the **Pool**, plus the calldata).
2. `keccak256(result.oldRoot)` is the hash of the current root, else `WrongOldRoot()`.
3. `IProofVerifier.verify(digest, signatures)` accepts 2 or 3 signatures over the signed result digest with kind `commitShields`, `block.chainid` and the **Pool** address. Else the `CommitteeVerifier` error, for example `NotEnoughSignatures(1, 2)` for 1 signature.
4. `publicData` decodes, and `proofHash` is the hash of its shield IDs, else `WrongProofHash(proofHash, expected)`.
5. There is one commitment for each shield ID, else `ShieldCountMismatch(shields, commitments)`.
6. Each shield ID is known, else `UnknownShield(shieldId)`, and its **Shield** is approved, else `ShieldNotApproved(shieldId, status)`. So a shield ID that is 2 times in one result reverts.
7. There is at least 1 commitment (else `NoCommitments()`), one memo for each commitment (else `MemoCountMismatch(commitments, memos)`), and room in the tree (else `NoteTreeFull(noteCount, added)`). Each commitment is a digest (else `InvalidCommitment(index)`) and `newRoot` is a digest (else `InvalidRoot()`), with the rule of `KoalaBearDigest.isCanonical`.

Then the **Pool** adds 1 to the nonce, marks each **Shield** committed, emits `ShieldCommitted(shieldId, leafIndex)` for each one and then one `NotesCommitted` event (see [Committed notes](#committed-notes)), and stores `newRoot`. The funds do not move: the net amounts stayed in the **Pool** at the **Approval**, and `totalValue` does not change. A committed **Shield** cannot get a **Refund** (`ShieldNotRefundable(shieldId, 5)`).

The **Pool** trusts the **Committee** for the commitments and `newRoot`, because Poseidon1 has no EVM version. The `roots` command of [`tools/reverify`](../tools/reverify/README.md) recomputes them from the **Pool** logs. The nonce and the signed `oldRoot` make sure that only one result lands for each nonce, and that results follow each other with no gap.

### Reads and events

| Item                                                                 | Value                                                                                                                   |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `nonce()`                                                            | The nonce of the next result. It starts at 0, and each `commitShields` or `transact` that lands adds 1                  |
| `currentRoot()`, `noteCount()`                                       | The current root and the number of leaves (see [Committed notes](#committed-notes))                                     |
| `isRecentRoot(bytes root)`                                           | True for the last 100 roots, with the current root. The first root `e_20` is one of them until 100 new roots replace it |
| `resultDigest(ResultKind kind, SignedResult result)`                 | The signed result digest that the **Pool** checks for `result`                                                          |
| `event ShieldCommitted(uint256 indexed shieldId, uint256 leafIndex)` | The **Shield** is the **Note** at `leafIndex` now                                                                       |

### Leader input

The **Leader** asks the co-signers to sign a `commitShields` result with the request `{ "kind": "commitShields", "input": { "shieldIds": ["1", "2"] } }`: the shield IDs as decimal strings, in ascending order. A co-signer builds the result itself from its own copy of the **Pool** logs and the **Pool** nonce and root at one block, and signs only when it gets the same digest.

## Admin

`GhostAdmin` holds the **Pool** settings, the screening settings, the **Committee** key hashes and the **Screener** key hash. The **Admin** is an SLH-DSA-SHA2-128s key. `GhostAdmin` stores only its 32-byte public key. Each action needs an **Admin** signature, and any account can send it. `GhostAdmin` holds no tokens and has no function that moves tokens, and the **Pool** has no function that `GhostAdmin` can call. So the **Admin** has no direct path to user funds.

The trust point is `SetCommitteeKeys` and `SetScreenerKey`. An **Admin** that sets the **Committee** key hashes to keys that it holds can sign any result, including an **Unshield** of any **Note** to any address. An **Admin** that sets the **Screener** key can approve or reject any queued **Shield**. The protection is the 48-hour wait: each of these changes is public (`ActionScheduled`) for 48 hours before it can run, so users can unshield and take back queued **Shields** first.

| Action             | Number | `data` (ABI encoding)                                  | When it takes effect                          |
| ------------------ | ------ | ------------------------------------------------------ | --------------------------------------------- |
| `Pause`            | 0      | empty                                                  | At once: `pause(nonce, signature)`            |
| `Unpause`          | 1      | empty                                                  | At once: `unpause(nonce, signature)`          |
| `Cancel`           | 2      | `(bytes32 actionId)`                                   | At once: `cancel(actionId, nonce, signature)` |
| `SetLimits`        | 3      | `(uint64 minShield, uint64 maxShield, uint64 poolCap)` | 48 hours after `schedule`                     |
| `SetProtocolFee`   | 4      | `(uint16 protocolFeeBps)`                              | 48 hours after `schedule`                     |
| `SetToken`         | 5      | `(address token, bool approved)`                       | 48 hours after `schedule`                     |
| `SetCommitteeKeys` | 6      | `(bytes32[3] keyHashes)`                               | 48 hours after `schedule`                     |
| `SetScreenerKey`   | 7      | `(bytes32 keyHash)`                                    | 48 hours after `schedule`                     |

The **Admin** signs this 32-byte digest:

```
adminDomain = keccak256("GhostBags.v1" ‖ uint256 chainId ‖ address admin)
digest = keccak256("GhostBags.v1.admin" ‖ adminDomain ‖ uint8 action ‖ keccak256(data) ‖ uint256 nonce)
```

All parts are packed (`abi.encodePacked`). `admin` is the address of `GhostAdmin`, and `chainId` is `block.chainid`, so a signature works only on one chain and one `GhostAdmin`. The signature is 7856 bytes (FIPS 205, deterministic, empty context). The SLH-DSA precompile at `0x786c617965720000000000000000000000000101` must return the 32-byte word 1 for `publicKey ‖ digest ‖ signature`.

`nonce` is any number that the **Admin** did not use before. Each nonce works one time (`nonceUsed(nonce)`), so a signature cannot run 2 times. The nonces do not need to be in order, so the **Admin** can sign actions for later. A signed action has no expiry: a signature that was never sent (for example an `unpause`) stays valid until its nonce is used. To make such a signature useless, send another action with the same nonce, or keep unsent signatures as secret as the key.

A change with a timelock has 2 steps:

1. `schedule(action, data, nonce, signature)` checks the action and its data, then the signature, and records `readyAt = block.timestamp + 48 hours`. It returns `actionId`, which is the digest. It emits `ActionScheduled(actionId, action, data, nonce, readyAt)`.
2. After `readyAt`, any account calls `execute(action, data, nonce)`. It emits `ActionExecuted(actionId, action, data)`. Each action runs at most one time. Before `readyAt` it reverts with `ActionNotReady(actionId, readyAt)`.

A `Cancel` removes a scheduled change at once (`ActionCancelled(actionId, nonce)`). It has no timelock because it changes no setting: it can only stop a change that has not run. `Pause` and `Unpause` emit `PauseChanged(paused, nonce)`. A **Pause** stops only new shields: `GhostPool.shield` and `quoteShield` revert with `ShieldsPaused()`. It does not change queued shields or the funds in the **Pool**. During a **Pause**, **Approvals**, **Rejects** and **Refunds** still work.

`refundDelay` and `protocolFeeRecipient` are set at deploy and no action changes them. The deploy refuses a `refundDelay` of 0 or more than 24 hours (`InvalidRefundDelay(refundDelay, 24 hours)`) and a zero `protocolFeeRecipient` (`InvalidProtocolFeeRecipient()`). A new **Screener** key waits 48 hours (`SetScreenerKey`), which is longer than the refund delay, so a user can take a queued **Shield** back before the new key decides it.

The checks, in order: the nonce is not used (else `NonceAlreadyUsed(nonce)`); for `schedule`, the action has a timelock (else `NotTimelocked(action)`) and its data is valid; the signature is valid (else `InvalidSignature()`). Data that is not valid reverts with the same errors as the deploy: `InvalidLimits(minShield, maxShield, poolCap)`, `ProtocolFeeTooHigh(fee, 100)`, `InvalidToken(token)` (approve a token with no code, or remove a token that is not in the list), `InvalidKeyHash(node)`, `DuplicateKeyHash(node)` and `InvalidScreenerKeyHash()`. `InvalidLimits` also covers a per-shield cap above `MAX_SHIELD_CEILING` or a pool cap above `POOL_CAP_CEILING`, so no change can turn a cap off. `execute` of a `SetToken` approval checks the decimals of the token again, and reverts with `InvalidTokenDecimals(token)` if they are not 6.

A token that is approved the first time gets the next asset number. A removed token keeps its asset number (`assetOf(token)`) and stays in `tokens()`, but `poolSettings(token).asset` is 0, so the **Pool** refuses new shields of it. A removal blocks only new shields. `transact` and the **Verifier nodes** check the token with `assetOf(token)`, so the **Notes** of a removed token can still be sent, merged and unshielded, and approved **Shields** of it still commit.

| Read                                              | Value                                                                        |
| ------------------------------------------------- | ---------------------------------------------------------------------------- |
| `poolSettings(token)`                             | The `PoolSettings` of the token (`IPoolSettings`)                            |
| `screeningSettings()`                             | The `ScreeningSettings` of the **Pool** (`IPoolSettings`)                    |
| `committeeKeyHashes()`                            | The 3 key hashes of the **Committee** (`ICommitteeKeys`)                     |
| `committeeKeyHash(node)`                          | The key hash of node 1, 2 or 3 (else `UnknownNode(node)`)                    |
| `screenerKeyHash()`                               | `keccak256` of the ML-DSA-65 public key of the **Screener** (`IScreenerKey`) |
| `adminPublicKey()`                                | The SLH-DSA public key of the **Admin**                                      |
| `tokens()`, `assetOf(token)`, `isApproved(token)` | The token list, with asset `i + 1` for `tokens()[i]`                         |
| `readyAt(actionId)`                               | The time when a scheduled change can run, or 0                               |
| `actionDigest(action, data, nonce)`               | The digest that the **Admin** signs                                          |

## Code

| Format               | TypeScript (`@ghostbags/crypto`)                                                                                                                                                                                    | Solidity (`contracts/src/`)                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Proof chain domain   | `proofChainDomain({ chainId, pool })`                                                                                                                                                                               | `ResultDigest.domain(chainId, pool)`                                                                  |
| Signed result digest | `resultDigest({ chainId, pool, kind, proofHash, publicData, oldRoot, newRoot, nonce })`                                                                                                                             | `ResultDigest.digest(chainId, pool, kind, proofHash, publicData, oldRoot, newRoot, nonce)`            |
| Packed input         | `encodeProofChainDomain`, `encodeResultDigest`                                                                                                                                                                      |                                                                                                       |
| Committee key hashes | `committeePublicKeys(seeds)`, `committeeKeyHash(publicKey)`                                                                                                                                                         | `CommitteeVerifier.keyHash(node)`                                                                     |
| Committee signatures |                                                                                                                                                                                                                     | `CommitteeVerifier.verify(digest, signatures)`, `MlDsa65.verify(publicKey, signature, message)`       |
| App registration     | `appRegistrationDigest(fields)`, `encodeAppRegistration(fields)`                                                                                                                                                    | `GhostPass.registrationDigest(holder, appName, feeRecipient, feeBps)`                                 |
| App change           | `appChangeDigest(fields)`, `encodeAppChange(fields)`                                                                                                                                                                | `GhostPass.changeDigest(appId, feeRecipient, feeBps, nonce)`, `GhostPass.changeApp(...)`              |
| Note tree            | `emptySubtrees()`, `noteTree(leaves)`, `appendLeaves(tree, leaves)`, `noteTreeRoot(tree)`, `noteTreePath(tree, index)`, `appendToFrontier(frontier, leaves)`, `frontierRoot(frontier)`                              | `INoteTree`: `NotesCommitted`, `noteCount()`, `currentRoot()`; `GhostPool.isRecentRoot(root)`         |
| Private send proof   | `privateSendMemoHash({ chainId, pool, memos })`, `provePrivateSend(parameters)`, `verifyPrivateSend({ chainId, pool, memos, statement, proof })`                                                                    | `GhostPool.privateSendMemoHash(memos)`                                                                |
| Transact public data | `privateSendData({ statement, token, memos })`, `encodeTransactData(data)`, `decodeTransactData(publicData)`, `privateSendStatement({ chainId, pool, data })`, `transactAction(publicData)`                         | `GhostPool.transact(result, signatures)`, `PrivateSendData`, `GhostPool.nullifierSpent(nullifier)`    |
| Unshield proof       | `unshieldMemoHash({ chainId, pool, appId, maxAppFeeBps, token, changeMemo })`, `recipientWord(address)`, `proveUnshield(parameters)`, `verifyUnshield({ ...binding, statement, proof })`                            | `GhostPool.unshieldMemoHash(appId, maxAppFeeBps, token, changeMemo)`, `GhostPool.quoteUnshield(...)`  |
| Unshield public data | `unshieldData({ statement, token, appId, maxAppFeeBps, changeMemo })`, `encodeUnshieldData(data)`, `decodeUnshieldData(publicData)`, `unshieldStatement({ chainId, pool, data })`                                   | `UnshieldData`, `Unshielded`                                                                          |
| Admin action         | `adminActionDigest({ chainId, admin, nonce, action })`, `adminActionData(action)`, `signAdminAction(seed, fields)`, `adminPublicKey(seed)`                                                                          | `GhostAdmin.actionDigest(action, data, nonce)`, `SlhDsa.verify(publicKey, message, signature)`        |
| Shield note and memo | `sealShieldNote(parameters)`, `randomBlinding(randomBytes)`, `nextMessageNumber(channel, usedTags, first)`                                                                                                          | `GhostPool.shield(...)`, `ShieldMemo`, `KoalaBearDigest.isCanonical(digest)`                          |
| Channel notes        | `openChannelNote({ owner, channel, messageNumber, memo, commitment })`, `channelTagWindow(channel, from, count)`, `noteNullifier(commitment, spendingKey)`                                                          |                                                                                                       |
| Payment memos        | `sealHandshakeMemo(parameters)`, `sealTaggedMemo(parameters)`, `openHandshakeMemo(parameters)`, `outgoingMemoTag(bag, index)`, `openSentHandshake(parameters)`                                                      |                                                                                                       |
| View key             | `encodeViewKey(viewKey)`, `decodeViewKey(text)`, `openHandshakeNote({ owner, channel, memo, commitment })`, `isSpendingKeyOf(spendingKey, owner)`                                                                   |                                                                                                       |
| Key bundle directory | `checkKeyBundle({ ghostAddress, keyBundle })`, `keyBundleCommitment(keyBundle)`                                                                                                                                     | `GhostDirectory.registerBundle(keyBundle)`, `GhostDirectory.registeredBlock(commitment)`              |
| Screening digest     | `screeningDigest({ chainId, pool, decision, shieldIds })`, `encodeScreeningBatch(batch)`, `screenerPublicKey(seed)`                                                                                                 | `GhostPool.screeningDigest(decision, batch)`, `GhostPool.approve`, `reject`, `refund`                 |
| Commit shields       | `commitShieldsResult({ chainId, pool, nonce, tree, shields })`, `shieldCommitment(shield)`, `encodeCommitShieldsPublicData(data)`, `decodeCommitShieldsPublicData(publicData)`, `commitShieldsProofHash(shieldIds)` | `GhostPool.commitShields(result, signatures)`, `GhostPool.resultDigest(kind, result)`, `SignedResult` |

In TypeScript, `kind` is the string `"transact"` or `"commitShields"`, and `chainId` and `nonce` are `bigint` values. The functions return a `Result`. An input with a bad field gives a `DigestFieldError`, and its `field` names the field. For example, a root that is not 48 bytes, or a number that is not from 0 to 2^256 - 1. A `pool` address must be lowercase or have a correct EIP-55 checksum.

In `commitShieldsResult`, each shield is `{ shieldId, asset, netAmount, hiddenOwner, memo }` from its `ShieldQueued` event, and `tree` is the note tree before the result. It returns the result fields, the commitments and the new tree. An empty list or a bad shield gives an `InvalidCommittableShieldError` with a `field` of `shields`, `shieldId`, `asset`, `netAmount`, `hiddenOwner` or `memo`.

In `screeningDigest`, `decision` is the string `"approve"` or `"reject"`, and `shieldIds` is a non-empty list of `bigint` values from 1 to 2^256 - 1, else a `DigestFieldError` with `field` `shieldIds`. `screenerPublicKey(seed)` gives `{ publicKey, keyHash }` for a 32-byte seed, else an `InvalidScreenerSeedError`.

In Solidity, `kind` is the `ResultKind` enum (`Transact` is 0, `CommitShields` is 1). A root that is not 48 bytes reverts with `InvalidRootLength(length)`.

A bad **Ghost address** gives an `InvalidGhostAddressError`. Its `reason` is `format` (not bech32m text), `checksum`, `prefix`, `length` (the payload is not 33 bytes) or `version`, and `prefix` is the expected prefix. A bad **Key bundle** gives an `InvalidKeyBundleError` with a `reason` of `hex`, `length`, `version` or `owner`. A bundle that is valid but has another hash gives a `KeyBundleMismatchError`. In Solidity, `BundleCommitment.commitment` reverts with `InvalidKeyBundleLength(length)` or `UnsupportedKeyBundleVersion(version)`.

In TypeScript, an admin action is a record with a `kind` (`"pause"`, `"unpause"`, `"cancel"`, `"setLimits"`, `"setProtocolFee"`, `"setToken"`, `"setCommitteeKeys"` or `"setScreenerKey"`) and its parameters. A parameter out of the range of its type gives a `DigestFieldError` with `field` `action`. An **Admin** seed has 48 bytes (else `InvalidAdminSeedError`). `SlhDsa.verify(publicKey, message, signature)` in `contracts/src/lib/SlhDsa.sol` is true only when the precompile call succeeds and returns a 32-byte word equal to 1, and it is false for a signature that is not 7856 bytes.

The ML-DSA-65 precompile call is in `contracts/src/lib/MlDsa65.sol`: `MlDsa65.verify(publicKey, signature, message)` is true only when the call succeeds and returns a 32-byte word equal to 1, and it is false for a public key that is not 1952 bytes or a signature that is not 3309 bytes.

## Health routes

Each service (**Verifier node**, **Screener**, **Relayer**, **Indexer**, **Proof archive**) serves `GET /health` for the public.

- The body is JSON with at least `service` (the name of the service) and `status`: `ok`, or `degraded` when the service runs but cannot do its work. The sections below list the other fields of each service.
- The status code is 200 while the service answers, also when `status` is `degraded`. A service that does not answer is down.
- The answer has `Cache-Control: no-store` and `Access-Control-Allow-Origin: *`, so a status page in a browser can read it from any origin.
- A service that pays gas (the **Relayer** and the **Screener**) gives its account in `address`, so a monitor can read its balance.

The **Indexer** reads the chain and serves these routes over HTTP. The bodies are JSON. Block numbers are decimal strings.

| Route                               | Response                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                       | `{ "service": "indexer", "status": "ok", "directoryBlock": "50417580", "poolBlock": "50417580", "notes": { "status": "synced", "noteCount": 5, "root": "0x…" } }`. `directoryBlock` and `poolBlock` are the last blocks of `GhostDirectory` and **Pool** logs that the indexer read, or `null`. `notes` is `null` when the indexer follows no **Pool**. `status` is `degraded` when `notes.status` is `diverged` |
| `GET /notes?from={leaf}`            | Up to 1000 notes from leaf index `from` (the default is 0), in leaf order, with the current root. See "Notes" below                                                                                                                                                                                                                                                                                              |
| `GET /shield-memos?from={shieldId}` | Up to 1000 memos of the `ShieldQueued` events from shield ID `from` (the default is 1), in shield ID order. See "Shield memos" below                                                                                                                                                                                                                                                                             |
| `GET /path/{leaf}`                  | The Merkle path of the leaf with this index to the current root. See "Merkle path" below                                                                                                                                                                                                                                                                                                                         |
| `GET /bundle/{ghostAddress}`        | `{ "ghostAddress": "gb1…", "keyBundle": "0x…", "commitment": "0x…", "blockNumber": "50417577", "transactionHash": "0x…" }`: the **Key bundle** of the address from `BundleRegistered`                                                                                                                                                                                                                            |

- `ghostAddress` in the path can be all lower case or all upper case. The answer has the lower-case address.
- A bad address gives status 400 with the code `InvalidGhostAddress` and a `reason` (as in `InvalidGhostAddressError`). An address with no bundle gives status 404 with the code `BundleNotFound`.
- The indexer serves only a bundle that matches its address. It skips a registered bundle that has no valid address (for example an `owner` that is not canonical).
- Do not trust the answer: check it as "GhostDirectory" above says.

### Notes

```json
{
  "from": 0,
  "noteCount": 5,
  "root": "0x…",
  "next": null,
  "notes": [
    {
      "leafIndex": 0,
      "commitment": "0x…",
      "memo": "0x…",
      "blockNumber": "50417580",
      "transactionHash": "0x…"
    }
  ]
}
```

- `noteCount` is the number of leaves in the tree, and `root` is its root. `next` is the `from` of the next page, or `null` on the last page. A `from` at or after `noteCount` gives no notes.
- The notes come from the `NotesCommitted` events (see "Committed notes"). A **Bag** finds its notes when it opens the memos.

### Shield memos

```json
{
  "from": "1",
  "shieldCount": "3",
  "next": null,
  "memos": [
    {
      "shieldId": "1",
      "memo": "0x11…",
      "blockNumber": "50417580",
      "transactionHash": "0x…"
    }
  ]
}
```

- The memos are the `memo` of each `ShieldQueued` event, with every status (queued, approved, rejected, refunded). Shield IDs are decimal strings.
- `shieldCount` is the highest shield ID that the indexer read. `next` is the shield ID of the next page, or `null` after the last page. Ask again with `from` = the last `shieldId` + 1 to read only new shields.
- A bad `from` gives status 400 with the code `InvalidShieldId`. An indexer that follows no **Pool** answers 503 with the code `ShieldMemosNotIndexed`.
- A wallet uses the memo tags to skip the message numbers of its self channel that a queued **Shield** already uses.

### Merkle path

```json
{
  "leafIndex": 3,
  "commitment": "0x…",
  "noteCount": 5,
  "root": "0x…",
  "path": [{ "sibling": "0x…", "right": true }]
}
```

- `path` has 20 steps, from the leaf to `root`, in the format of "Note tree" above. Each `sibling` is 48 bytes. Without the `0x`, `path` is the input of the library `merkleRoot(leaf, path)`.
- `root` is the root of the moment. A proof can use it while it is one of the last 100 roots of the **Pool**.

### Note route errors

- A `from` or `leaf` that is not a whole number from 0 to 1048575 gives status 400 with the code `InvalidLeafIndex`. A leaf that is not in the tree yet gives status 404 with the code `LeafNotFound` and the `noteCount`.
- An indexer that follows no **Pool** answers `/notes` and `/path` with status 503 and the code `NotesNotIndexed`.
- The indexer checks each `NotesCommitted` event: the `firstLeafIndex`, the number of memos, each commitment, and `newRoot` against its own tree. When a check fails, it stops adding notes and answers with status 503, the code `NotesOutOfSync`, a `reason` (`gap`, `conflict`, `shape`, `commitment`, `full` or `root`) and the `blockNumber` of the event.
- Do not trust the answer: check that the root is a root of the **Pool**, and check each commitment against the note that its memo opens to.

### Finding the notes of a Bag

A client finds the **Notes** of a **Bag** from `/notes` alone, so the indexer does not learn which notes belong to the **Bag**. Every SDK does these steps, in leaf order, from the first leaf that it has not read:

1. Add each commitment to its own copy of the note tree. It needs only the right edge of the tree: one node for each of the 20 levels.
2. For a tagged memo (101 bytes, format byte `0x11`), take the tag (bytes 1 to 16) and look for it in the tags of each known channel: the self channel, each inbound channel (opened by a handshake to the **Bag**) and each open outbound channel (opened by a handshake of the **Bag**). The tags of a channel are `channelTags(channel, 1, count)`, for the message numbers from 1 to 256 past the next number of the channel. Skip a memo with no known tag. The note of a tag of an outbound channel belongs to the receiver: it is a sent note, and its owner is the receiver of the channel.
3. Open the memo with `openTagged(channel, n, memo)`. Keep the note only when `noteCommitment(value, asset, owner, blinding)` is the commitment of the leaf. A note whose commitment is another one is fake, and the client drops it. Its message number still counts as used.
4. For a handshake memo (1317 bytes, format byte `0x12`), try `openHandshake(seed, 0, memo)`. When it opens and the note commitment is the leaf, keep the note (message 0) and add its channel as an inbound channel with next number 1. When the commitment is another one, drop the note and the channel. When it does not open, compare the outgoing tag (bytes 1121 to 1136) with `outgoingTag(seed, 0, i)` for `i` from 0 to 64 past the next outgoing index. On a match, `openOutgoing(seed, 0, i, memo)` gives the channel and the receiver's owner: mark that outbound channel open, and set the next outgoing index past `i`.
5. The nullifier of the note is `nullifier(commitment, spendingKey)`. Two leaves with the same commitment have the same nullifier, and only one of them can be spent, so the client keeps the first one.
6. At the last page, the root of its tree must be the `root` of the answer, and `isRecentRoot(root)` of the **Pool** must be true. Else the answer is wrong.
7. A **Note** is spent when `nullifierSpent(nullifier)` of the **Pool** is true.

Step 4 needs the **Bag seed**, and step 5 needs the spending key. A client with a **View key** does the steps in "Reading a Bag with a View key".

The token of a **Note** is the token whose asset in the pool settings (`tokens()` and `assetOf(token)` of `settings()`) is the asset of the note.

### Reading a Bag with a View key

A client with a **View key** does steps 1 to 3, 6 and 7 of "Finding the notes of a Bag" with the channels of the **View key**. It keeps the first of 2 leaves with the same commitment. It does these steps in place of steps 4 and 5:

- For a handshake memo, it opens message 0 of each channel that it knows. The message key is `mk0 = SHAKE256(len(label) ‖ label ‖ channel)`, 32 bytes, with the label `orbinum/v1/message-key` and a one-byte length. The note is ChaCha20-Poly1305 with the key `mk0`, a zero nonce and the additional data `memo[0..1137]` (the format byte, the X-Wing ciphertext and the outgoing tag), over `memo[1233..1317]`. The plaintext is the value (16 bytes, little-endian), the asset (4 bytes, little-endian) and the blinding (48 bytes). The note counts only when its commitment with the owner of the channel is the leaf: the **Bag** owner for an inbound channel, the receiver for an outbound channel. A pending outbound channel becomes open at that leaf.
- A received note in the **View key** list has its nullifier from the list, and step 7 gives its spent status. Every other note has an unknown spent status. A sent note belongs to the receiver, so its spent status is unknown.

### Sending a Private send

Every SDK sends a **Private send** in these steps:

1. Read the **Network fee** with `GET /network-fee` from a **Verifier node**.
2. Pick 1 or 2 unspent **Notes** of the token that hold the amount and the **Network fee**. The change (the inputs minus the amount and the fee) is a new **Note** of the sender, in its self channel. If no 2 **Notes** hold it, the **Bag** must **Merge** first (see "Merges" below).
3. Read all notes from `/notes`, build the note tree, check its root with `isRecentRoot(root)`, and take the Merkle path of each spent **Note** from this tree. Do not ask the indexer for the path, so that it does not learn which **Notes** are spent.
4. Seal the payment memo and the change memo as in "Payment memos": read the receiver's **Key bundle** from the indexer and check it against `GhostDirectory`, then use a tagged memo in an open channel to the receiver, or else a handshake. The change memo takes its self-channel number with the one rule of that section. A message number is never used for 2 different notes.
5. Prove the send, then `POST /verify` to a node. When the node does not answer, answers with a 5xx status, `404` or `429`, send the same body to the next node. Do not make a new proof: the proof hash stays the same, and the **Leader** gives the same answer for the same proof.
6. Read `GET /status/{proofHash}` until the status is `landed` or `rejected`. On `404 UnknownProof`, or on `rejected` with a code that can pass later (`PreviousResultNotLanded`, `NotEnoughSignatures`, `ChainUnavailable`, `LeaderUnavailable`, `NotLeader`, `Unavailable`), send the same body with `POST /verify` again.
7. After `landed`, find the `NotesCommitted` event whose first commitment is the first commitment of the statement. Its transaction is the transaction of the send.

The notes are spent only when the result is in a block. A refused proof or a result that reverts spends no **Note**.

### Merges

A **Merge** is a **Private send** from a **Bag** to itself with 2 input **Notes**: the payment is the sum of the inputs minus the **Network fee**, and the change is 0. A send spends at most 2 **Notes** and an **Unshield** spends 1. When no 2 **Notes** (send) or no 1 **Note** (unshield) hold the amount and the **Network fee**, every SDK plans the **Merges** in the same way:

1. Use only the unspent **Notes** of the token with a value above the **Network fee**, from the largest to the smallest (the lower leaf index first for the same value).
2. Take the fewest **Notes** that hold the amount and all fees: with `k` the inputs of the last step (2 for a send, 1 for an unshield) and `m` **Merges**, the largest `k + m` **Notes** minus `m + 1` **Network fees** must hold the amount. Take the smallest such `m`.
3. The first **Merge** joins the 2 largest **Notes**. Each next **Merge** joins the new **Note** of the last **Merge** and the next **Note**. A send then spends the last new **Note** and the next **Note**. An unshield spends the last new **Note**.
4. Before the user agrees, show the fee of each **Merge** and of the last step.
5. Run the steps in order. Each **Merge** must be in a block, and its new **Note** must be in the indexer's note tree, before the next step makes its proof, because each proof needs a Merkle path to a recent root.

## Verifier node routes

Each **Verifier node** serves these routes over HTTP. The bodies are JSON. Integers that can be larger than 2^53 - 1, such as a nonce, are decimal strings.

| Route                     | Response                                                                                                                                                                                                              |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`             | `{ "service": "verifier", "status": "ok", "nodeId": 1, "lastNonce": "12" }`. `nodeId` is 1, 2 or 3. `lastNonce` is the last nonce that the node signed, or `null`                                                     |
| `GET /pending`            | The **Pending feed**: a stream of server-sent events (`text/event-stream`) with the signed results that wait for a **Relayer**. See "Pending feed" below                                                              |
| `POST /verify`            | Takes the proof of a **Private send** or an **Unshield** and gives back the signed `transact` result. See "Verify route" below                                                                                        |
| `GET /status/{proofHash}` | The state of a proof. See "Verify route" below                                                                                                                                                                        |
| `GET /network-fee`        | `{ "networkFee": "2000" }`: the **Network fee** that this node takes, in base units of the token, as a decimal string (`VERIFIER_NETWORK_FEE`). A node with no **Pool** gives status 503 and the code `NotConfigured` |

The verifier `status` is `degraded` when the last read of the **Pool** logs failed or when the notes of the node do not match the chain root. A node with no **Pool** says `ok`.

An error response has a status code and the body `{ "error": "<code>", "message": "<text>" }`. An unknown route gives status 404 and the code `NotFound`.

A node signs the signed result digest of at most one result for each nonce, and it signs only nonces higher than the last nonce that it signed. The signature is ML-DSA-65 over the 32-byte digest, the same message that `CommitteeVerifier` checks.

### Verify route

`POST /verify` takes a **Private send** or an **Unshield** on any node. The body of a **Private send** is JSON:

```json
{
  "proof": "0x…",
  "statement": {
    "air": "orbinum/transfer/v1-n2",
    "roots": ["…", "…"],
    "nullifiers": ["…", "…"],
    "commitments": ["…", "…"],
    "asset": 1,
    "fee": "2000",
    "memoHash": "…"
  },
  "memos": ["0x…", "0x…"],
  "token": "0x…"
}
```

- `proof` is the raw STARK proof. `statement` is the library statement of the proof (see "Private send memo hash"). `memos` are the memos of the 2 outputs, in output order. `token` is the token of the notes.
- The node checks, in this order: the size of the body, the rate limit of the client IP, the form, the size of the proof, the 2 memos (each is a tagged or a handshake memo of the library), the fee (at least the **Network fee** of the node), the memo hash (it must bind this chain, this **Pool** and the 2 memos), the token (its asset in the pool settings is the asset of the statement), the roots (each is one of the recent roots of the **Pool**), and the nullifiers (different and not spent). Only then does a node check the STARK proof.
- The body of an **Unshield** has the `orbinum/unshield/v1` statement (see "Unshield memo hash"), `token`, `appId` (a decimal string), `maxAppFeeBps` (a number) and `changeMemo` (`0x` when the whole note leaves):

```json
{
  "proof": "0x…",
  "statement": {
    "air": "orbinum/unshield/v1",
    "root": "…",
    "nullifier": "…",
    "amount": "600000",
    "fee": "2000",
    "asset": 1,
    "changeCommitment": "…",
    "recipient": "…",
    "memoHash": "…",
    "call": null
  },
  "token": "0x…",
  "appId": "1",
  "maxAppFeeBps": 30,
  "changeMemo": "0x…"
}
```

- For an **Unshield**, the node checks, in this order: the size of the proof, the change memo (a tagged or handshake memo when there is a change note, else `0x`), the fee, the memo hash, the recipient word (12 zero bytes and an address), the token, the **App fee** (`quoteUnshield` of the **Pool**: it must be at most `maxAppFeeBps`), the root, the nullifier, and the token transfers (an `eth_call` of `transfer` from the **Pool** to the protocol fee recipient, the **App** fee recipient and the recipient must not revert). Only then does a node check the STARK proof.
- Node 2 and node 3 forward the proof to the **Leader** after the cheap checks, and give back the answer of the **Leader**. The **Leader** builds the result, and each co-signer checks the STARK proof again when it builds its own copy.
- The **Leader** keeps the state of each proof by its `proofHash`. The same proof again, on any node, gives the same answer. It does not make a second result.

The answer is a proof status. It has status 200 when the result is signed, and status 202 when the result is not signed after `VERIFIER_VERIFY_WAIT_MS`:

```json
{
  "proofHash": "0x…",
  "status": "signed",
  "result": {
    "fields": { "kind": "transact", "nonce": "7", "…": "…" },
    "digest": "0x…",
    "signatures": [{ "nodeId": 1, "publicKey": "0x…", "signature": "0x…" }]
  }
}
```

| `status`   | Meaning                                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| `checking` | The **Leader** has the proof and builds or signs its result                                                |
| `signed`   | The result has 2 or 3 signatures and waits to land. `result` has the same form as a **Pending feed** event |
| `landed`   | The result is on the chain                                                                                 |
| `rejected` | The **Leader** refused the proof. The answer has `error` and `message`, with the codes below               |

`GET /status/{proofHash}` gives the same status with status 200, on any node (node 2 and node 3 ask the **Leader**). A proof that the **Leader** does not know gives status 404 with the code `UnknownProof`. A value that is not `0x` and 64 hex digits gives status 400 with the code `InvalidProofHash`.

A refusal has the body `{ "error": "<code>", "message": "<text>" }`:

| Status | `error`                   | Reason                                                                     |
| ------ | ------------------------- | -------------------------------------------------------------------------- |
| 400    | `BadRequest`              | The body is not JSON or does not have the form above                       |
| 403    | `BadForwardSignature`     | The forward headers are not a valid signature of another node              |
| 409    | `NotLeader`               | A node that is not the **Leader** got a forwarded proof                    |
| 409    | `NullifierSpent`          | The proof spends a note that is spent                                      |
| 413    | `TooLarge`                | The body is larger than the node takes                                     |
| 413    | `ProofTooLarge`           | The proof is larger than `VERIFIER_MAX_PROOF_BYTES`                        |
| 422    | `InvalidMemo`             | A memo is not a tagged memo (101 bytes) or a handshake memo (1317 bytes)   |
| 422    | `FeeTooLow`               | The fee of the proof is lower than the **Network fee**                     |
| 422    | `MemoHashMismatch`        | The memo hash is not the hash of this chain, this **Pool** and the 2 memos |
| 422    | `UnknownToken`            | The **Pool** has no such token with the asset of the statement             |
| 422    | `UnknownRoot`             | A root of the proof is not one of the recent roots of the **Pool**         |
| 422    | `DuplicateNullifier`      | The proof spends the same note two times                                   |
| 422    | `AppFeeTooHigh`           | The **App fee** now is above the max **App fee** of an **Unshield**        |
| 422    | `TokenTransferRefused`    | The token would refuse a transfer of an **Unshield** from the **Pool**     |
| 422    | `InvalidProof`            | The STARK proof does not verify                                            |
| 429    | `RateLimited`             | The client IP sent too many proofs in the window. Try again later          |
| 503    | `ChainUnavailable`        | The node cannot read the **Pool** now, or its logs are behind the **Pool** |
| 503    | `LeaderUnavailable`       | Node 2 or node 3 cannot reach the **Leader**                               |
| 503    | `NotEnoughSignatures`     | Fewer than 2 nodes would sign                                              |
| 503    | `PreviousResultNotLanded` | The **Leader** waits for an earlier result to land                         |
| 503    | `NotConfigured`           | The node has no **Pool** (`VERIFIER_POOL_ADDRESS`)                         |

### Forwarded proofs (node to node)

Node 2 or node 3 sends `POST /verify` to the **Leader** with the same body and 2 headers: `x-ghostbags-forwarded-by` (its node ID) and `x-ghostbags-forward-signature`, its ML-DSA-65 signature over `keccak256("GhostBags.v1.forward" ‖ proofHash)`, where the tag is 20 ASCII bytes. The **Leader** checks the signature with the committee public key of that node. It does not count a forwarded proof against the IP of the node, because the node counted it against the IP of the client. A request with forward headers that is refused before its signature is valid (bad JSON, a bad form or a bad signature) counts against the IP that sent it, and an IP over its limit gets `RateLimited` first.

### Co-sign route (node to node)

The **Leader** sends `POST /internal/cosign` to each of the other 2 nodes. The body is JSON:

```json
{
  "request": { "kind": "commitShields", "input": {} },
  "fields": {
    "chainId": "1952",
    "pool": "0x…",
    "kind": "commitShields",
    "proofHash": "0x…",
    "publicData": "0x…",
    "oldRoot": "0x…",
    "newRoot": "0x…",
    "nonce": "7"
  },
  "leader": { "nodeId": 1, "signature": "0x…" }
}
```

- `request` is what the co-signer needs to recompute the result. `kind` is `transact` or `commitShields`. The form of `input` depends on the kind.
- `fields` are the fields of the signed result digest that the **Leader** built. `chainId` and `nonce` are decimal strings.
- `leader.signature` is the ML-DSA-65 signature of the **Leader** over the co-sign request message `keccak256("GhostBags.v1.cosign" ‖ digest)`, where `digest` is the signed result digest of `fields` and the tag is 19 ASCII bytes. This message is never a result digest, so this signature cannot count as a result signature.

The co-signer checks, in this order: the body is not larger than the internal body limit (2 MiB by default), the body has this form, this node is not the **Leader**, `leader.nodeId` is the **Leader** in its own config, the digest of `fields` can be computed, and `leader.signature` is valid for the committee public key of the **Leader**. Then it recomputes the result from `request` and its own view of the chain. It signs only if its own digest is the same, and only under the nonce rule above.

A signed reply has status 200 and the body `{ "nodeId": 2, "nonce": "7", "digest": "0x…", "signature": "0x…" }`, where `signature` is over `digest`. The **Leader** checks this signature with the committee public key of that node before it uses it. A refusal has an error body:

| Status | `error`              | Reason                                                           |
| ------ | -------------------- | ---------------------------------------------------------------- |
| 400    | `BadRequest`         | The body does not have the form above, or a field is not valid   |
| 403    | `NotLeader`          | `leader.nodeId` is not the **Leader** in the config of this node |
| 403    | `BadLeaderSignature` | `leader.signature` is not valid for the key of the **Leader**    |
| 409    | `NotCosigner`        | This node is the **Leader**, so it does not co-sign              |
| 409    | `NonceAlreadySigned` | This node signed a different result for this nonce               |
| 409    | `StaleNonce`         | This node signed a higher nonce                                  |
| 413    | `TooLarge`           | The body is larger than the internal body limit                  |
| 422    | `CannotRecompute`    | This node cannot build a result from `request`                   |
| 422    | `ResultMismatch`     | The result that this node builds is different from `fields`      |
| 503    | `Unavailable`        | This node cannot store its signed nonce, so it does not sign     |

The result that the **Leader** hands over has 2 or 3 signatures, in ascending node order, the order that `CommitteeVerifier` needs.

The **Leader** writes each signed result to the file `<VERIFIER_NONCE_FILE>.unlanded` before it sends the result on, and it deletes the file when the result lands. When the **Leader** starts and this file holds a result, it lands that result before it builds a new one. So a restart between the signature and the landing does not stop the **Committee** at that nonce.

### Pending feed

`GET /pending` on each node is the **Pending feed**. It is a stream of server-sent events. Each signed result is one event:

```
event: result
id: 7
data: {"fields":{"chainId":"1952","pool":"0x…","kind":"commitShields","proofHash":"0x…","publicData":"0x…","oldRoot":"0x…","newRoot":"0x…","nonce":"7"},"digest":"0x…","signatures":[{"nodeId":1,"publicKey":"0x…","signature":"0x…"},{"nodeId":2,"publicKey":"0x…","signature":"0x…"}]}
```

- `id` is the nonce of the result, as a decimal string.
- `fields` has the same form as in the co-sign request. `digest` is the signed result digest of `fields`.
- `signatures` has 2 or 3 entries in ascending node order. `publicKey` is the committee public key of the node (1952 bytes) and `signature` is its ML-DSA-65 signature over `digest` (3309 bytes). This is the list that `CommitteeVerifier` takes, as `abi.encode((uint8 node, bytes publicKey, bytes signature)[])` with `node` = `nodeId`.

When a client connects, the node first sends the result that waits to land, if there is one. Then it sends each new result at once. While no result arrives, the node sends the comment line `: keep-alive` every 15 seconds, so that proxies keep the stream open.

The **Leader** puts each result on its own feed and sends it to the other 2 nodes, and each node puts it on its feed. So a **Relayer** gets each result from any node that runs. The **Leader** takes the result off its feed after it lands. The other nodes keep their last result on the feed until a result with a higher nonce arrives. So a client can get a result that has already landed, and it must not send a result whose nonce has landed.

### Pending push route (node to node)

The **Leader** sends `POST /internal/pending` to each of the other 2 nodes, with the same JSON as the `data` of a feed event. The route needs no other authentication, because the committee signatures prove the result. A node checks, in this order: the body is not larger than the internal body limit, the body has this form, `fields.chainId` and `fields.pool` are the chain and the Pool of this node, the digest of `fields` can be computed and is `digest`, there are at least 2 signatures in ascending node order, each `publicKey` is the committee key of its node, and each signature is valid. Then it puts the result on its feed.

A result on the feed gives status 200 and `{ "nonce": "7", "digest": "0x…" }`. A refusal has an error body:

| Status | `error`          | Reason                                                                          |
| ------ | ---------------- | ------------------------------------------------------------------------------- |
| 400    | `BadRequest`     | The body does not have the form above, or a field is not valid                  |
| 409    | `StaleResult`    | The node has a result with a higher nonce, or a different result for this nonce |
| 413    | `TooLarge`       | The body is larger than the internal body limit                                 |
| 422    | `OtherPool`      | `fields.chainId` or `fields.pool` is not the chain or the Pool of this node     |
| 422    | `DigestMismatch` | `digest` is not the signed result digest of `fields`                            |
| 422    | `BadSignatures`  | Fewer than 2 signatures, not in ascending order, a wrong key or a bad signature |

## Proof archive routes

The **Proof archive** keeps the raw STARK proof of each `transact` result in 2 copies. The name of a proof is its `proofHash`: `keccak256` of the proof bytes, the value in the signed result digest and in the result that the **Pool** gets.

| Route                    | Response                                                                                                                                                                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /proof/{proofHash}` | Status 200 with the raw proof bytes, `Content-Type: application/octet-stream`, `Cache-Control: public, max-age=31536000, immutable`, and `x-ghostbags-archive-copy: 1` or `2`: the copy that served the proof                                             |
| `PUT /proof/{proofHash}` | Stores a proof that the **Committee** signed in both copies. See "Proof upload" below                                                                                                                                                                     |
| `GET /health`            | `{ "service": "archive", "status": "ok", "copies": [{ "copy": 1, "kind": "directory", "publicUrl": "https://…" }, { "copy": 2, "kind": "s3", "publicUrl": null }] }`. `kind` is `directory` or `s3`. `publicUrl` is the public URL of the copy, or `null` |

- `proofHash` is `0x` and 64 hex digits, in any case, else status 400 with the code `BadProofHash`.
- `GET` reads copy 1 first and then copy 2. `?copy=1` or `?copy=2` reads one copy only, and another value gives status 400 with the code `BadCopy`. The archive serves only bytes whose `keccak256` is `proofHash`. No copy with the proof gives status 404 with the code `ProofNotFound`. When a copy that was read failed or had other bytes, and no copy served the proof, the status is 503 with the code `CopiesUnavailable`.
- Each copy holds a proof at the key `proof/{proofHash}`, with `proofHash` in lower case. A public copy (a public bucket or a web server over a folder) therefore serves the same bytes at `{public URL}/proof/{proofHash}`.

To check a proof, download it from any copy, check that its `keccak256` is the `proofHash` of the result on the chain, and verify it with `verifyTransfer` of `@orbinum/crypto` 0.3.1 against the statement that `privateSendStatement` rebuilds from the `publicData` (see "Transact result of a private send").

### Proof upload

The body of `PUT /proof/{proofHash}` is JSON: the proof and the signed result in the form of the **Pending feed**.

```json
{
  "proof": "0x…",
  "result": {
    "fields": {
      "chainId": "1952",
      "pool": "0x…",
      "kind": "transact",
      "proofHash": "0x…",
      "publicData": "0x…",
      "oldRoot": "0x…",
      "newRoot": "0x…",
      "nonce": "7"
    },
    "digest": "0x…",
    "signatures": [{ "nodeId": 1, "publicKey": "0x…", "signature": "0x…" }]
  }
}
```

The archive recomputes the signed result digest from `fields` and checks each signature with the **Committee** key of its `nodeId` (not with the `publicKey` of the body). It counts each node once. A stored proof gives status 200 and `{ "proofHash": "0x…", "copies": [{ "copy": 1, "status": "stored" }, { "copy": 2, "status": "stored" }] }`. Sending the same proof again is safe.

| Status | Code                   | When                                                                                                             |
| ------ | ---------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 400    | `BadUpload`            | The body is not JSON, or it has no proof as `0x` and hex, or no signed result                                    |
| 400    | `ProofHashMismatch`    | `keccak256(proof)` or the `proofHash` of `fields` is not the hash in the path                                    |
| 403    | `NotSignedByCommittee` | Fewer than 2 **Committee** nodes signed the digest of `fields`                                                   |
| 413    | `ProofTooLarge`        | The proof is larger than the limit of the archive (262144 bytes by default), or the body is too large            |
| 422    | `NotTransact`          | `kind` is not `transact`. A `commitShields` result has no STARK proof                                            |
| 503    | `CopiesUnavailable`    | A copy did not store the proof. `copies` in the body has `"status": "failed"` for it. Send the proof again later |

The **Leader** sends each signed `transact` proof to its archive (`VERIFIER_ARCHIVE_URL`) right after the **Committee** signs it. It keeps the upload on its disk and sends it again until the archive answers 200, so a proof that gets `CopiesUnavailable` or no answer reaches both copies later.

## Relayer routes

| Route         | Response                                                                                                                                                                                                                                                                                                                                                                         |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health` | `{ "service": "relayer", "status": "ok", "address": "0x…", "feeds": [{ "connected": true }, { "connected": false }], "sent": 2, "lastLandedNonce": "1" }`. `status` is `degraded` when no feed is connected, or while the last send failed and the relayer tries it again. `address` is the account that pays the gas. `lastLandedNonce` is `null` before the first result lands |

## Screener routes

The **Screener** reads the **Shield queue** of one **Pool**, checks each depositor against a public sanctions list and sends one **Approval** or **Reject** batch with its signature (see "Screening" above). It serves these routes over HTTP. The bodies are JSON. Shield IDs and counts are decimal strings.

| Route                           | Response                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /screen/status/{shieldId}` | `{ "shieldId": "3", "status": "rejected", "transactionHash": "0x…" }`. `status` is the status of the **Shield** on the chain: `waiting`, `approved`, `rejected`, `refunded` or `committed`. `transactionHash` is the `approve` or `reject` transaction that this **Screener** sent for the **Shield**, or `null`                                                |
| `GET /health`                   | `{ "service": "screener", "status": "ok", "address": "0x…", "sanctionsList": { "addresses": 127, "updatedAt": "2027-01-02T08:53:05.334Z" }, "shieldCount": "4" }`. `address` is the account that sends the batches. `status` is `degraded` when no sanctions list is loaded or the last read of the chain failed. `shieldCount` is `null` before the first read |

- `shieldId` is a whole number from 1 to 2^256 - 1 with no leading zero, else status 400 with the code `InvalidShieldId`. A shield ID that the **Pool** does not have gives status 404 with the code `UnknownShield`. When the **Screener** cannot read the chain, the route gives status 503 with the code `ChainUnavailable`.
- The status comes from the chain, so it is also correct after a restart of the **Screener**. A client that can read the chain can get the same status from `getShield(shieldId)` on the **Pool** (`status` 1 = waiting, 2 = approved, 3 = rejected, 4 = refunded, 5 = committed).

### Sanctions list

The **Screener** uses the Specially Designated Nationals (SDN) list of the US Treasury Office of Foreign Assets Control (OFAC). By default it loads `https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.XML` from the OFAC Sanctions List Service, with no API key.

- It takes each `<id>` whose `idType` starts with `Digital Currency Address - ` (for example `ETH`, `USDT`, `USDC`, `ARB`, `BSC`) and whose `idNumber` is an EVM address (`0x` and 40 hex digits). An EVM address is the same on every EVM chain, so the **Screener** uses the addresses of every asset tag. It compares addresses in lower case.
- It can also load a JSON list of address strings, for example a per-asset list of `github.com/0xB10C/ofac-sanctioned-digital-currency-addresses` (branch `lists`). These lists come from the same SDN data, but they can lag behind the OFAC file, and the `ETH` list alone does not have the EVM addresses that OFAC lists under other asset tags.
- An operator can add a deny list of more addresses. The testnet uses it to reject a test address.
- It loads the list at start and does not start without it. Then it loads the list again every hour (`SCREENER_LIST_REFRESH_MS`). When a later load fails, it keeps the last good list.

The **Screener** rejects a **Shield** when its depositor is on the list, and it approves all other **Shields**. It puts all **Rejects** of a round in batches, and the **Approvals** in one batch for each token and App.

## Monitor routes

The monitor reads the health route of each service (see "Health routes" above) and gives the state of the network to the public. Its answers have `Cache-Control: no-store` and `Access-Control-Allow-Origin: *`.

| Route         | Response                                                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /status` | The state of each service. See "Status" below                                                                                                                                              |
| `GET /`       | The same state as plain text (`text/plain`): one line for the network, then one line for each service                                                                                      |
| `GET /health` | `{ "service": "monitor", "status": "ok", "services": 7, "pendingAlerts": 0 }`. `pendingAlerts` is the number of alerts that wait for the webhook. `status` is `degraded` while alerts wait |

### Status

```json
{
  "service": "monitor",
  "status": "degraded",
  "services": [
    {
      "name": "relayer",
      "url": "https://relayer.example",
      "state": "down",
      "reason": "The health route does not answer.",
      "checkedAt": "2027-01-03T10:00:00.000Z",
      "health": { "service": "relayer", "status": "ok", "address": "0x…" },
      "address": "0x…",
      "balance": "4000000000000000",
      "lowBalance": true
    }
  ]
}
```

- `services` has one entry for each configured service, in the configured order.
- `state` is `unknown` before the first check, then `ok`, `degraded` (the health route says `degraded`) or `down` (the health route does not answer, answers with a status that is not 200, or gives a body with no `service` and `status`). `reason` tells why a service is not `ok`, or is `null`.
- `health` is the last health body that the service gave, also while it is `down`, or `null`.
- `address` is the last `address` of the health body, or `null`. `balance` is its last balance on the chain in wei, as a decimal string, or `null`. `lowBalance` is `true` while the balance is under the minimum of the monitor.
- `status` is `ok` only when every service is `ok` and no balance is low.

### Monitor alerts

The monitor sends one alert for each change of state, as a JSON `POST` (`Content-Type: application/json`) to its webhook. All values are strings. A webhook that does not answer with a 2xx status gets the alert again at the next check, in order.

| `kind`              | When                                                                                | More fields                        |
| ------------------- | ----------------------------------------------------------------------------------- | ---------------------------------- |
| `service-down`      | A service is `down` or `degraded` in a set number of checks in a row (2 by default) | `state`, `reason`                  |
| `service-recovered` | A service that had a `service-down` alert is `ok` again                             | none                               |
| `low-balance`       | The balance of the `address` of a service falls under the minimum                   | `address`, `balance`, `minBalance` |
| `balance-recovered` | A balance that had a `low-balance` alert is at the minimum or higher again          | `address`, `balance`, `minBalance` |

```json
{
  "source": "ghostbags-monitor",
  "kind": "low-balance",
  "service": "relayer",
  "url": "https://relayer.example",
  "at": "2027-01-03T10:00:00.000Z",
  "address": "0x…",
  "balance": "4000000000000000",
  "minBalance": "10000000000000000",
  "text": "relayer has a low balance: 0.004 at 0x…, under the minimum 0.01 (https://relayer.example)"
}
```

`balance` and `minBalance` are in wei. `text` is one line for a person, with the amounts in whole units of the native token (OKB on X Layer).
