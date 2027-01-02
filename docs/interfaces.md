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

## Committee signatures

The **Committee** has 3 **Verifier nodes**, numbered 1, 2 and 3. Each node has an ML-DSA-65 key. `CommitteeVerifier` stores `keyHash = keccak256(publicKey)` for each node. It accepts a signed result only with valid signatures of at least 2 different nodes over the 32-byte digest.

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

All entries must be valid. A third entry that is not valid makes the call revert, also when 2 entries are valid. The 3 stored key hashes must be different and not zero, so 2 valid entries always come from 2 different keys.

On X Layer testnet, a call with 2 signatures uses about 452,000 gas, and most of it is for the 10.5 KB of calldata. A call with 3 signatures uses about 666,000 gas.

## Code

| Format               | TypeScript (`@ghostbags/crypto`)                                                        | Solidity (`contracts/src/`)                                                                     |
| -------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Proof chain domain   | `proofChainDomain({ chainId, pool })`                                                   | `ResultDigest.domain(chainId, pool)`                                                            |
| Signed result digest | `resultDigest({ chainId, pool, kind, proofHash, publicData, oldRoot, newRoot, nonce })` | `ResultDigest.digest(chainId, pool, kind, proofHash, publicData, oldRoot, newRoot, nonce)`      |
| Packed input         | `encodeProofChainDomain`, `encodeResultDigest`                                          |                                                                                                 |
| Committee key hashes | `committeePublicKeys(seeds)`, `committeeKeyHash(publicKey)`                             | `CommitteeVerifier.keyHash(node)`                                                               |
| Committee signatures |                                                                                         | `CommitteeVerifier.verify(digest, signatures)`, `MlDsa65.verify(publicKey, signature, message)` |

In TypeScript, `kind` is the string `"transact"` or `"commitShields"`, and `chainId` and `nonce` are `bigint` values. The functions return a `Result`. An input with a bad field gives a `DigestFieldError`, and its `field` names the field. For example, a root that is not 48 bytes, or a number that is not from 0 to 2^256 - 1. A `pool` address must be lowercase or have a correct EIP-55 checksum.

In Solidity, `kind` is the `ResultKind` enum (`Transact` is 0, `CommitShields` is 1). A root that is not 48 bytes reverts with `InvalidRootLength(length)`.
