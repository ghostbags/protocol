# Test vectors

The contracts, the crypto core and every SDK must agree on each digest and encoding. To make sure of this, they all read the same JSON test vectors in [`vectors/`](../vectors/).

## Rules

- The crypto core (`packages/crypto`) makes every vector file. Do not edit a vector file by hand.
- A test reads a vector file and checks its own code against it. It does not make vectors.
- The SDK (`sdks/ts`) bundles the crypto core. For a suite whose function the SDK only re-exports, or wraps so that it throws, the `packages/crypto` test is the SDK side. An SDK test reads the file when the SDK adds its own code, for example `exportViewKey` with `view-keys`.
- One file holds one **suite**: a set of vectors with the same fields. The file name is the suite name, for example `vectors/precompile-signatures.json`.

To make the files again after a change to the generator:

```sh
vp run @ghostbags/crypto#vectors
```

A test in `packages/crypto` fails if a committed file is different from the generator output. `vp check` does not format `vectors/`, so the files stay the same as the generator output.

## File format

```json
{
  "format": "ghostbags-test-vectors",
  "version": 1,
  "suite": "precompile-signatures",
  "description": "What the vectors are and how to use them.",
  "vectors": [{ "name": "a unique sentence that names the case" }]
}
```

| Field         | Value                                                                                                |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| `format`      | Always `ghostbags-test-vectors`                                                                      |
| `version`     | The format version, a JSON number. It is `1`. A change that old readers cannot read adds 1.          |
| `suite`       | The suite name. It is the same as the file name without `.json`.                                     |
| `description` | A short text for people                                                                              |
| `vectors`     | An array of objects. Each object has a unique `name`. The suite sets the other fields, in its table. |

Values in a vector:

- **Bytes** are a string: `0x` and then lowercase hex, 2 digits for each byte. Empty bytes are `0x`.
- **Addresses** are bytes (20 bytes), in lowercase. Solidity reads them with `vm.parseJsonAddress`.
- **Integers** larger than `2^53 - 1` are decimal strings, because JavaScript numbers lose precision above that value. Smaller integers can be JSON numbers.
- **Names and enum values** are strings.

A reader rejects a file with a different `format`, `version` or `suite`.

## Suite `precompile-signatures`

Signatures that the X Layer post-quantum precompiles accept. Each vector is one precompile call that returns 1.

| Field        | Bytes                            | Value                                                                                                              |
| ------------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `name`       |                                  | A unique sentence                                                                                                  |
| `scheme`     |                                  | `ml-dsa-65` or `slh-dsa-sha2-128s`                                                                                 |
| `precompile` | 20                               | `0x786c617965720000000000000000000000000100` (ML-DSA-65) or `0x786c617965720000000000000000000000000101` (SLH-DSA) |
| `seed`       | 32 (ML-DSA-65), 48 (SLH-DSA)     | The key generation seed. It is a public test seed. Never use it for real funds.                                    |
| `publicKey`  | 1952 (ML-DSA-65), 32 (SLH-DSA)   | The public key                                                                                                     |
| `message`    | 32                               | The signed message                                                                                                 |
| `signature`  | 3309 (ML-DSA-65), 7856 (SLH-DSA) | A deterministic signature (FIPS 204 and FIPS 205 with an empty context)                                            |
| `input`      | 5293 (ML-DSA-65), 7920 (SLH-DSA) | The precompile input. ML-DSA-65: `publicKey ‖ signature ‖ message`. SLH-DSA: `publicKey ‖ message ‖ signature`.    |
| `output`     | 32                               | The precompile result: `0x00…01`                                                                                   |

The TypeScript test checks each vector against the X Layer PQ SDK (`xlayer-pqc`): the key from the seed, the input encoding and the signature.

## Suite `app-keys`

App ML-DSA-65 keys that come from a **Bag seed**, so an **Integrator** has no extra secret to back up. Each vector is one key and one precompile call that returns 1.

The key with number `n` is made in 2 steps:

1. `seed = HKDF-SHA-512(ikm = bagSeed, salt = "GhostBags.v1", info = "ghostbags/app/mldsa/{n}", length = 32)` (RFC 5869). The salt and the label are UTF-8 text. `{n}` is `n` in decimal, with no leading zeros. `n` is a whole number from 0 to 4294967295.
2. `(publicKey, secretKey) = ML-DSA-65.KeyGen(seed)` (FIPS 204, the 32-byte seed ξ).

| Field        | Bytes | Value                                                                    |
| ------------ | ----- | ------------------------------------------------------------------------ |
| `name`       |       | A unique sentence                                                        |
| `bagSeed`    | 32    | The **Bag seed**. It is a public test seed. Never use it for real funds. |
| `index`      |       | The key number `n`, a JSON number                                        |
| `salt`       | 12    | The HKDF salt: UTF-8 `GhostBags.v1`                                      |
| `label`      |       | The HKDF info: `ghostbags/app/mldsa/{n}`                                 |
| `seed`       | 32    | The HKDF output and ML-DSA-65 key generation seed                        |
| `publicKey`  | 1952  | The public key                                                           |
| `message`    | 32    | The signed message                                                       |
| `signature`  | 3309  | A deterministic signature (FIPS 204 with an empty context)               |
| `precompile` | 20    | `0x786c617965720000000000000000000000000100` (ML-DSA-65)                 |
| `input`      | 5293  | The precompile input: `publicKey ‖ signature ‖ message`                  |
| `output`     | 32    | The precompile result: `0x00…01`                                         |

The TypeScript test checks each seed against the HKDF of Node.js, and each key, signature and input against the X Layer PQ SDK (`xlayer-pqc`).

## Suite `bag-seeds`

**Bag seeds**, their 24-word backup, the keys that `openBag` gives, and the encrypted seed store. An SDK in another language must give the same words and keys, and must decrypt `encrypted` with `password`.

- A **Bag seed** is 32 random bytes. It is the `@orbinum/crypto` wallet root. A **Bag** uses account 0 of that root.
- The backup is the BIP-39 English mnemonic of the 32 bytes as entropy (24 words). The words encode the seed itself. There is no BIP-39 passphrase and no PBKDF2 step.
- The encrypted seed store is one JSON record:
  1. `key = Argon2id(password = UTF-8(NFKC(password)), salt, m = memoryKiB, t = iterations, p = parallelism, version = 0x13, length = 32)` (RFC 9106). The default costs are the RFC 9106 second recommended option: 64 MiB, 3 passes, 4 lanes.
  2. `ciphertext = XChaCha20-Poly1305(key, nonce, associated data = UTF-8("ghostbags-encrypted-bag-seed/1")).encrypt(seed)`: 32 bytes of seed and a 16-byte tag.
  3. The salt (16 bytes) and the nonce (24 bytes) are new random bytes for each encryption. The vectors use fixed values, so the output is stable.

| Field           | Bytes | Value                                                                                          |
| --------------- | ----- | ---------------------------------------------------------------------------------------------- |
| `name`          |       | A unique sentence                                                                              |
| `seed`          | 32    | The **Bag seed**. It is a public test seed. Never use it for real funds.                       |
| `mnemonic`      |       | The 24 words, with one space between words                                                     |
| `account`       |       | `0`, the `@orbinum/crypto` account of the **Bag**                                              |
| `spendingKey`   | 48    | `spendingKey(seed, 0)`: 96 hex characters, no `0x` (the library form)                          |
| `owner`         | 48    | `owner(spendingKey)`: 96 hex characters, no `0x`                                               |
| `selfChannel`   | 32    | `selfChannel(seed, 0)`: 64 hex characters, no `0x`                                             |
| `keyBundle`     | 1265  | The **Key bundle** of `accountAddress(seed, 0)`                                                |
| `password`      |       | The password, as the user types it                                                             |
| `passwordBytes` | any   | The Argon2id password input: UTF-8 of the NFKC form of `password`                              |
| `encrypted`     |       | The encrypted seed store record: `format`, `version`, `kdf`, `cipher` and `ciphertext` (below) |

| `encrypted` field | Value                                           |
| ----------------- | ----------------------------------------------- |
| `format`          | `ghostbags-encrypted-bag-seed`                  |
| `version`         | `1`                                             |
| `kdf.name`        | `argon2id`                                      |
| `kdf.version`     | `19` (Argon2 version `0x13`)                    |
| `kdf.memoryKiB`   | Memory in KiB, from `8 × parallelism` to 262144 |
| `kdf.iterations`  | Passes, from 1 to 16                            |
| `kdf.parallelism` | Lanes, from 1 to 16                             |
| `kdf.salt`        | 16 bytes                                        |
| `cipher.name`     | `xchacha20-poly1305`                            |
| `cipher.nonce`    | 24 bytes                                        |
| `ciphertext`      | 48 bytes: the encrypted seed and the tag        |

The TypeScript test checks the first backup against the BIP-39 reference vectors, each key against `@orbinum/crypto`, and each record with the Argon2id of Node.js and XChaCha20-Poly1305. The second case uses the seed of the `app-keys` suite and a password in decomposed Unicode form.

## Suite `bundle-commitments`

**Key bundles**, their **Ghost addresses** and their on-chain commitments. [`interfaces.md`](interfaces.md) gives the formats. An SDK in another language must give the same addresses from the bundles, and the contracts must give the same `commitment`.

| Field            | Bytes | Value                                                                          |
| ---------------- | ----- | ------------------------------------------------------------------------------ |
| `name`           |       | A unique sentence                                                              |
| `bagSeed`        | 32    | The **Bag seed**. It is a public test seed. Never use it for real funds.       |
| `account`        |       | `0`, the `@orbinum/crypto` account of the **Bag**                              |
| `keyBundle`      | 1265  | The **Key bundle** of `accountAddress(bagSeed, 0)`                             |
| `owner`          | 48    | Bytes 1 to 48 of `keyBundle`: 96 hex characters, no `0x` (the library form)    |
| `xWingPublicKey` | 1216  | Bytes 49 to 1264 of `keyBundle`                                                |
| `addressHash`    | 32    | `SHA3-256(0x12 ‖ "orbinum/v1/address" ‖ keyBundle)`                            |
| `ghostAddress`   |       | `bech32m("gb", 0x01 ‖ addressHash)`, the `gb1…` **Ghost address**              |
| `orbinumAddress` |       | The same data words with the prefix `orbpq`: the `address` of `accountAddress` |
| `commitment`     | 32    | `keccak256(keyBundle)`, the value that `GhostDirectory` stores                 |

The TypeScript test checks each bundle and address against `@orbinum/crypto`, the hash with SHA3-256 of `@noble/hashes`, and both addresses with bech32m of `@scure/base`. The contract test checks `commitment` with `BundleCommitment.commitment`. The cases include the bags of the `bag-seeds` suite.

## Suite `result-digests`

Signed result digests and proof chain domains. [`interfaces.md`](interfaces.md) gives the formats.

| Field            | Bytes | Value                                                          |
| ---------------- | ----- | -------------------------------------------------------------- |
| `name`           |       | A unique sentence                                              |
| `chainId`        |       | The EVM chain ID, a decimal string                             |
| `pool`           | 20    | The **Pool** address                                           |
| `kind`           |       | `transact` or `commitShields`                                  |
| `proofHash`      | 32    | The proof hash                                                 |
| `publicData`     | any   | The public data of the result                                  |
| `oldRoot`        | 48    | The root before the result                                     |
| `newRoot`        | 48    | The root after the result                                      |
| `nonce`          |       | The **Pool** nonce, a decimal string                           |
| `domain`         | 32    | The proof chain domain of `chainId` and `pool`                 |
| `publicDataHash` | 32    | `keccak256(publicData)`                                        |
| `encoded`        | 257   | The packed digest input                                        |
| `digest`         | 32    | `keccak256(encoded)`, the message that the **Committee** signs |

The TypeScript test checks each vector against the packed encoding of viem (`encodePacked`). The Foundry test `contracts/test/ResultDigest.t.sol` checks the Solidity library against each vector.

## Suite `app-registrations`

**App** registrations that `GhostPass` accepts. Each vector is one `registerApp` call, signed with a key of the `app-keys` suite. [`interfaces.md`](interfaces.md) gives the registration digest. All vectors are for a local chain (chain ID 31337) and a `GhostPass` at `0x5eed0000000000000000000000000000000000a1`.

| Field           | Bytes | Value                                                                    |
| --------------- | ----- | ------------------------------------------------------------------------ |
| `name`          |       | A unique sentence                                                        |
| `chainId`       |       | The EVM chain ID, a decimal string                                       |
| `ghostPass`     | 20    | The `GhostPass` address                                                  |
| `holder`        | 20    | The account that calls `registerApp` and gets the **GhostPass**          |
| `appName`       |       | The **App** name, a string                                               |
| `feeRecipient`  | 20    | The account that gets the **App fee**                                    |
| `feeBps`        |       | The **App fee** in basis points, a JSON number from 0 to 65535           |
| `nonce`         |       | The signed nonce, a decimal string. It is always `0` for a registration. |
| `bagSeed`       | 32    | The **Bag seed** of the App key. It is a public test seed.               |
| `appKeyIndex`   |       | The App key number `n`                                                   |
| `appKeySeed`    | 32    | The ML-DSA-65 key generation seed of the App key                         |
| `publicKey`     | 1952  | The App public key                                                       |
| `publicKeyHash` | 32    | `keccak256(publicKey)`, the hash that `GhostPass` stores                 |
| `encoded`       | 162   | The packed registration digest input                                     |
| `digest`        | 32    | `keccak256(encoded)`, the message that the App key signs                 |
| `signature`     | 3309  | A deterministic signature of `digest`                                    |
| `precompile`    | 20    | `0x786c617965720000000000000000000000000100` (ML-DSA-65)                 |
| `input`         | 5293  | The precompile input: `publicKey ‖ signature ‖ digest`                   |
| `output`        | 32    | The precompile result: `0x00…01`                                         |

One vector has a fee of 31 basis points with a good signature, so a test can show that the fee check fails and not the signature check. Two vectors use the same App key, so a test can show that a key registers only one **App**.

The TypeScript test checks each vector against the packed encoding of viem and against the X Layer PQ SDK (`xlayer-pqc`). The Foundry test `contracts/test/GhostPass.t.sol` installs the stub with these inputs (`AppRegistrationVectors.asPrecompileVectors`) and calls `registerApp` with each vector.

## Suite `app-changes`

**App** changes that `GhostPass` accepts. Each vector is one `changeApp` call for App 1, signed with a key of the `app-keys` suite. App 1 is the **App** of the first `app-registrations` vector (App key 0, fee 30). [`interfaces.md`](interfaces.md) gives the change digest. All vectors are for a local chain (chain ID 31337) and a `GhostPass` at `0x5eed0000000000000000000000000000000000a1`.

| Field           | Bytes | Value                                                                     |
| --------------- | ----- | ------------------------------------------------------------------------- |
| `name`          |       | A unique sentence                                                         |
| `chainId`       |       | The EVM chain ID, a decimal string                                        |
| `ghostPass`     | 20    | The `GhostPass` address                                                   |
| `appId`         |       | The App ID, a decimal string                                              |
| `feeRecipient`  | 20    | The new fee recipient                                                     |
| `feeBps`        |       | The new **App fee** in basis points, a JSON number from 0 to 65535        |
| `nonce`         |       | The App nonce that `GhostPass` stores before the change, a decimal string |
| `bagSeed`       | 32    | The **Bag seed** of the App key. It is a public test seed.                |
| `appKeyIndex`   |       | The App key number `n`                                                    |
| `appKeySeed`    | 32    | The ML-DSA-65 key generation seed of the App key                          |
| `publicKey`     | 1952  | The App public key                                                        |
| `publicKeyHash` | 32    | `keccak256(publicKey)`                                                    |
| `encoded`       | 140   | The packed change digest input                                            |
| `digest`        | 32    | `keccak256(encoded)`, the message that the App key signs                  |
| `signature`     | 3309  | A deterministic signature of `digest`                                     |
| `precompile`    | 20    | `0x786c617965720000000000000000000000000100` (ML-DSA-65)                  |
| `input`         | 5293  | The precompile input: `publicKey ‖ signature ‖ digest`                    |
| `output`        | 32    | The precompile result: `0x00…01`                                          |

The first 4 vectors are 2 paths of changes with nonces 1, 2 and 3: a decrease from 30 to 10, an increase to 20 with a new fee recipient, then either the same fee with the first fee recipient (the pending increase stays) or a decrease to 5 (the pending increase is cancelled). One vector has a fee of 31 with a good signature, so a test can show that the fee check fails. One vector is signed with App key 1, which is not the key of App 1.

## Suite `account-executes`

Signed `execute` calls of a **GhostAccount**. Each vector is one account key from a **Bag seed** and one call that it signs. [`interfaces.md`](interfaces.md#ghostaccount) gives the key label and the execute digest. All vectors are for a local chain (chain ID 31337), with accounts at the fixed addresses `0xacc0…0001` and `0xacc0…0002`.

| Field             | Bytes | Value                                                                          |
| ----------------- | ----- | ------------------------------------------------------------------------------ |
| `name`            |       | A unique sentence                                                              |
| `chainId`         |       | The EVM chain ID, a decimal string                                             |
| `account`         | 20    | The **GhostAccount** address                                                   |
| `to`              | 20    | The called address                                                             |
| `value`           |       | The OKB of the call in wei, a decimal string                                   |
| `data`            |       | The call data                                                                  |
| `nonce`           |       | The signed nonce, a decimal string                                             |
| `bagSeed`         | 32    | The **Bag seed** of the account key. It is a public test seed.                 |
| `accountKeyIndex` |       | The account key number `n`                                                     |
| `salt`            | 12    | The HKDF salt: UTF-8 `GhostBags.v1`                                            |
| `label`           |       | The HKDF info: `ghostbags/account/mldsa/{n}`                                   |
| `accountKeySeed`  | 32    | The HKDF output and ML-DSA-65 key generation seed                              |
| `publicKey`       | 1952  | The account public key                                                         |
| `publicKeyHash`   | 32    | `keccak256(publicKey)`, the CREATE2 salt and the hash that the account stores  |
| `encoded`         | 168   | The packed execute digest input                                                |
| `digest`          | 32    | `keccak256(encoded)`, the message that the account key signs                   |
| `mlDsaSignature`  | 3309  | A deterministic signature of `digest`                                          |
| `signature`       |       | `abi.encode(publicKey, mlDsaSignature)`, the `signature` argument of `execute` |
| `precompile`      | 20    | `0x786c617965720000000000000000000000000100` (ML-DSA-65)                       |
| `input`           | 5293  | The precompile input: `publicKey ‖ mlDsaSignature ‖ digest`                    |
| `output`          | 32    | The precompile result: `0x00…01`                                               |

Two vectors are calls 0 and 1 of the same account (a token transfer, then 1 wei with no call data), so a test can run them in order and replay them. The third vector uses another **Bag seed** and the last key number.

The TypeScript test checks each seed against the HKDF of Node.js, each encoding against viem, and each key, signature and input against the X Layer PQ SDK (`xlayer-pqc`). The Foundry test `contracts/test/GhostAccount.t.sol` installs the stub with these inputs (`AccountExecuteVectors.asPrecompileVectors`), deploys each account at its vector address and calls `execute`.

## Suite `committee-signatures`

ML-DSA-65 signatures of a test **Committee** over a signed result digest. Each vector is the signature of one node, and one precompile call that returns 1. The 3 nodes sign the same digest: the `digest` of the `result-digests` vector that `result` names.

| Field        | Bytes | Value                                                                           |
| ------------ | ----- | ------------------------------------------------------------------------------- |
| `name`       |       | A unique sentence                                                               |
| `node`       |       | The node number: 1, 2 or 3, a JSON number                                       |
| `seed`       | 32    | The key generation seed. It is a public test seed. Never use it for real funds. |
| `publicKey`  | 1952  | The public key                                                                  |
| `keyHash`    | 32    | `keccak256(publicKey)`, the value that `CommitteeVerifier` stores               |
| `result`     |       | The `name` of a vector in `result-digests`                                      |
| `message`    | 32    | The signed message: the digest of that result                                   |
| `signature`  | 3309  | A deterministic signature (FIPS 204 with an empty context)                      |
| `precompile` | 20    | `0x786c617965720000000000000000000000000100` (ML-DSA-65)                        |
| `input`      | 5293  | The precompile input: `publicKey ‖ signature ‖ message`                         |
| `output`     | 32    | The precompile result: `0x00…01`                                                |

The TypeScript test checks each key, signature and input against the X Layer PQ SDK (`xlayer-pqc`), and each `message` against the `result-digests` file. The Foundry test `contracts/test/CommitteeVerifier.t.sol` installs a stub that accepts the 3 inputs, and checks `CommitteeVerifier` with them. Read the file in Solidity with `contracts/test/utils/CommitteeSignatureVectors.sol`. Its `installStub(vectors)` puts an ML-DSA-65 stub that accepts these inputs at the precompile address.

## Suite `screening-batches`

**Screener** decisions over batches of **Shields**, signed with ML-DSA-65 by a test **Screener** key (seed `0x21` × 32). The 4 vectors approve shields 1 and 2, approve shield 1, reject shield 1, and reject shields 1 and 2, all on chain 31337 for the pool address `0x5eed0000000000000000000000000000000000b1`. [`interfaces.md`](interfaces.md) gives the digest rule.

| Field               | Bytes | Value                                                                           |
| ------------------- | ----- | ------------------------------------------------------------------------------- |
| `name`              |       | A unique sentence                                                               |
| `seed`              | 32    | The key generation seed. It is a public test seed. Never use it for real funds. |
| `publicKey`         | 1952  | The public key of the **Screener**                                              |
| `keyHash`           | 32    | `keccak256(publicKey)`, the `screenerKeyHash` of the pool settings              |
| `chainId`           |       | The chain ID, a decimal string                                                  |
| `pool`              | 20    | The **Pool** address                                                            |
| `decision`          |       | `approve` or `reject`                                                           |
| `shieldIds`         |       | The shield IDs of the batch, in order, as decimal strings                       |
| `digest`            | 32    | The screening digest, the signed message                                        |
| `signature`         | 3309  | A deterministic signature (FIPS 204 with an empty context)                      |
| `screenerSignature` |       | `abi.encode(publicKey, signature)`, the `signature` argument of the **Pool**    |
| `precompile`        | 20    | `0x786c617965720000000000000000000000000100` (ML-DSA-65)                        |
| `input`             | 5293  | The precompile input: `publicKey ‖ signature ‖ digest`                          |
| `output`            | 32    | The precompile result: `0x00…01`                                                |

The TypeScript test checks each digest against an independent `encodePacked`, and each key, signature and input against the X Layer PQ SDK (`xlayer-pqc`). The Foundry test `contracts/test/pool/GhostPoolScreening.t.sol` deploys a **Pool** at `pool`, installs a stub that accepts the 4 inputs, and checks `approve`, `reject` and `refund` with them, and that `screeningDigest` gives each `digest`. Read the file in Solidity with `contracts/test/utils/ScreeningBatchVectors.sol`. `contracts/config/screener/31337.json` has the same public key, for local deploys.

## Suite `empty-subtrees`

The roots `e_0` to `e_20` of the empty subtrees of the note tree. [`interfaces.md`](interfaces.md) gives the rule. There is one vector for each height.

| Field    | Bytes | Value                                                                   |
| -------- | ----- | ----------------------------------------------------------------------- |
| `name`   |       | A unique sentence                                                       |
| `height` |       | The height `k`, from 0 to 20, a JSON number                             |
| `root`   | 48    | `e_k`. `e_0` is 48 zero bytes. `e_20` is the first root of the **Pool** |

The TypeScript test checks that each root is the library compression of the root below it. The Foundry test `contracts/test/pool/GhostPoolCommitShields.t.sol` checks that the first root of a new **Pool** is the `root` of height 20. Read the file in Solidity with `contracts/test/utils/EmptySubtreeVectors.sol`.

## Suite `note-trees`

Small note trees with the root and the Merkle path of each leaf.

| Field             | Bytes   | Value                                                       |
| ----------------- | ------- | ----------------------------------------------------------- |
| `name`            |         | A unique sentence                                           |
| `leaves`          | 48 each | The leaves, from index 0                                    |
| `root`            | 48      | The root of the depth-20 tree                               |
| `paths`           |         | One path for each leaf: `index` (a JSON number) and `steps` |
| `steps[].sibling` | 48      | The sibling node, from the leaf up                          |
| `steps[].right`   |         | `true` when the node on the path is the right child         |

The library form of a digest is the same hex with no `0x`. The TypeScript test folds each path with the library `merkleRoot(leaf, path)` and checks that it gives `root`.

## Suite `transfer-proofs`

**Private send** proofs of `@orbinum/crypto` 0.3.1 (`orbinum/transfer/v1-n2`). [`interfaces.md`](interfaces.md) gives the memo hash and the statement.

The library prover is deterministic: the same witness and entropy always give the same proof. A proof is about 175 KB, so the file holds the proof hash and the inputs that make the proof, not the proof itself. To write the proofs to `packages/crypto/dist/sample-proofs/` (or to another folder):

```sh
vp run @ghostbags/crypto#sample-proofs
node packages/crypto/scripts/write-sample-proofs.ts <folder>
```

The script checks each proof against `proofHash`.

| Field         | Bytes | Value                                                                                                 |
| ------------- | ----- | ----------------------------------------------------------------------------------------------------- |
| `name`        |       | A unique sentence                                                                                     |
| `chainId`     |       | The EVM chain ID, a decimal string                                                                    |
| `pool`        | 20    | The **Pool** address                                                                                  |
| `memos`       | any   | The 2 memos. The vectors use tagged memos (101 bytes).                                                |
| `memoHash`    | 32    | `keccak256(domain ‖ keccak256(memos[0]) ‖ keccak256(memos[1]))`                                       |
| `witness`     |       | The library witness JSON: `inputs`, `outputs`, `asset`, `fee`, `memoHash`. It holds public test keys. |
| `entropy`     | 64    | The prover entropy                                                                                    |
| `statement`   |       | The library statement JSON of the proof                                                               |
| `proofLength` |       | The length of the proof in bytes                                                                      |
| `proofHash`   | 32    | `keccak256(proof)`, where `proof = proveTransfer(JSON of witness, entropy)`                           |

The first 2 vectors are the same **Private send** for 2 different **Pool** addresses. The TypeScript test makes each proof again, checks `proofHash` and the statement, verifies the proof with the library, and checks that the proof of the first vector does not verify with the statement of the second.

## Suite `unshield-proofs`

**Unshield** proofs of `@orbinum/crypto` 0.3.1 (`orbinum/unshield/v1`). [`interfaces.md`](interfaces.md) gives the memo hash, the statement and the transact public data. The proofs are not in the file: `vp run @ghostbags/crypto#sample-proofs` writes them with the **Private send** proofs and checks each one against `proofHash`.

| Field          | Bytes | Value                                                                                                        |
| -------------- | ----- | ------------------------------------------------------------------------------------------------------------ |
| `name`         |       | A unique sentence                                                                                            |
| `chainId`      |       | The EVM chain ID, a decimal string                                                                           |
| `pool`         | 20    | The **Pool** address                                                                                         |
| `token`        | 20    | The token of the note                                                                                        |
| `appId`        |       | The **App**, a decimal string                                                                                |
| `maxAppFeeBps` |       | The max **App fee** in basis points, a JSON number                                                           |
| `changeMemo`   | any   | The tagged memo of the change note, or `0x` when the whole note leaves                                       |
| `memoHash`     | 32    | `keccak256("GhostBags.v1.unshield" ‖ domain ‖ appId ‖ maxAppFeeBps ‖ token ‖ keccak256(changeMemo))`, packed |
| `witness`      |       | The library witness JSON. It holds public test keys. `recipient` is the left-padded recipient address        |
| `entropy`      | 64    | The prover entropy                                                                                           |
| `statement`    |       | The library statement JSON of the proof                                                                      |
| `publicData`   | any   | The transact public data `abi.encode(uint8 1, UnshieldData)` for this statement                              |
| `proofLength`  |       | The length of the proof in bytes                                                                             |
| `proofHash`    | 32    | `keccak256(proof)`, where `proof = proveUnshield(JSON of witness, entropy)`                                  |

The first 2 vectors are the same **Unshield** for 2 different **Pool** addresses. The third spends a whole note, with no **App** and no change note. The TypeScript tests make each proof again and check the memo hash against viem `encodePacked`. The Solidity tests decode `publicData` and check that `GhostPool.unshieldMemoHash` gives `memoHash` for the **Pool** at `pool` on chain `chainId`.

## Suite `shield-notes`

Notes that a **Bag** makes for a **Shield**, with `@orbinum/crypto` 0.3.1. [`interfaces.md`](interfaces.md) gives the shield memo format.

| Field           | Bytes | Value                                                                                           |
| --------------- | ----- | ----------------------------------------------------------------------------------------------- |
| `name`          |       | A unique sentence                                                                               |
| `bagSeed`       | 32    | The **Bag seed**. It is a public test seed.                                                     |
| `owner`         | 48    | The owner of account 0, 96 hex characters with no `0x` (the library form)                       |
| `selfChannel`   | 32    | The self channel of account 0, 64 hex characters with no `0x`                                   |
| `asset`         |       | The asset number of the token, a JSON number                                                    |
| `value`         |       | The net amount of the note in base units, a decimal string                                      |
| `messageNumber` |       | The message number of the tagged memo in the self channel, a JSON number from 1                 |
| `blinding`      | 48    | The blinding of the note, 96 hex characters with no `0x`                                        |
| `hiddenOwner`   | 48    | `hiddenOwner(owner, blinding)`, the value that `GhostPool.shield` takes                         |
| `memo`          | 101   | The tagged memo: `0x11 ‖ memoTag ‖ ciphertext`. It opens to `{ value, asset, blinding }`.       |
| `memoTag`       | 16    | The tag of message `messageNumber` in the self channel                                          |
| `commitment`    | 48    | `commitmentFromHidden(value, asset, hiddenOwner)`, the commitment of the **Note**, with no `0x` |

The first vector is a **Shield** of 0.1 with a **Protocol fee** of 0.10% and an **App fee** of 0.30%, so its `value` is 99,600. The second has a blinding with the largest canonical word (`0x7effffff`, little-endian).

The TypeScript test opens each memo and computes each hidden owner and commitment with `@orbinum/crypto`. The Foundry test `contracts/test/pool/GhostPoolShield.t.sol` shields with the `hiddenOwner` and `memo` of the first vector. Read the file in Solidity with `contracts/test/utils/ShieldNoteVectors.sol`.

## Suite `payment-memos`

Memos of the payment output of a **Private send**, with `@orbinum/crypto` 0.3.1. The first payment from a sender **Bag** to a receiver **Bag** is a handshake memo, and the later payments are tagged memos in the channel that the handshake opened. [`interfaces.md`](interfaces.md#payment-memos) gives the formats.

| Field                  | Bytes     | Value                                                                                                                         |
| ---------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `name`                 |           | A unique sentence                                                                                                             |
| `senderSeed`           | 32        | The **Bag seed** of the sender. It is a public test seed.                                                                     |
| `receiverSeed`         | 32        | The **Bag seed** of the receiver. It is a public test seed.                                                                   |
| `receiverGhostAddress` |           | The `gb1` **Ghost address** of the receiver                                                                                   |
| `receiverOwner`        | 48        | The owner of the receiver, 96 hex characters with no `0x`                                                                     |
| `outgoingIndex`        |           | The outgoing index of the handshake that opened the channel, a JSON number from 0                                             |
| `format`               |           | `handshake` or `tagged`                                                                                                       |
| `messageNumber`        |           | 0 for a handshake, else the message number of the tagged memo in the channel, a JSON number from 1                            |
| `channel`              | 32        | The channel that the handshake opened, 64 hex characters with no `0x`                                                         |
| `value`                |           | The value of the note in base units, a decimal string                                                                         |
| `asset`                |           | The asset number of the token, a JSON number                                                                                  |
| `blinding`             | 48        | The blinding of the note, 96 hex characters with no `0x`                                                                      |
| `memo`                 | 1317, 101 | The handshake memo (`0x12 ‖ …`) or the tagged memo (`0x11 ‖ memoTag ‖ ciphertext`). It opens to `{ value, asset, blinding }`. |
| `memoTag`              | 16        | A tagged memo: the tag of message `messageNumber`. A handshake: the outgoing tag `outgoingTag(senderSeed, 0, outgoingIndex)`  |
| `commitment`           | 48        | `noteCommitment(value, asset, receiverOwner, blinding)`, the leaf that the memo must match, with no `0x`                      |

The vectors for seed `0x03` to seed `0x7f` are one handshake and 2 tagged memos (messages 1 and 2) of the same channel. The last vector is a handshake in the other direction, which opens another channel.

The TypeScript test opens each handshake with `openHandshake(receiverSeed, 0, memo)` and `openOutgoing(senderSeed, 0, outgoingIndex, memo)`, and each tagged memo with `openTagged(channel, messageNumber, memo)`. It also checks the tags, the ghost address and the commitment.

## Suite `view-keys`

**View keys** of **Bags**, encoded and decoded. [`interfaces.md`](interfaces.md#view-key) gives the format. Each vector is a valid **View key** (`valid` is `true`) or a string that a reader must refuse (`valid` is `false`).

| Field     | Value                                                                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`    | A unique sentence                                                                                                                                                        |
| `valid`   | `true` or `false`                                                                                                                                                        |
| `text`    | The **View key** string, `gbview1.` and URL-safe base64                                                                                                                  |
| `bagSeed` | Valid only: the **Bag seed** (32 bytes) that gives `owner`, the self channel and the nullifiers. It is a public test seed.                                               |
| `viewKey` | Valid only: the decoded fields `chainId`, `pool` (lowercase), `owner`, `selfChannel`, `channels` (`self`, `inbound`, `outbound`) and `notes` (`commitment`, `nullifier`) |
| `reason`  | Invalid only: `format`, `version`, `length` or `field`                                                                                                                   |

The TypeScript test decodes each valid `text` to `viewKey`, encodes it to the same `text`, and checks `owner`, the self channel and each nullifier against the library with `bagSeed`. It checks that each invalid `text` is refused with its `reason`. The SDK test `sdks/ts/test/view-key-vectors.test.ts` opens the **Bag** of each valid `bagSeed` and checks that `exportViewKey` gives `text`.

## Suite `commit-shields`

`commitShields` results of the **Committee**, in order, for chain 31337 and a **Pool** at `0x5eed0000000000000000000000000000000000b1`. The first result commits shields 1 and 2 to the empty tree with nonce 0. The second commits shield 3 after them with nonce 1. The shields use the hidden owners, memos, assets and net amounts of the `shield-notes` vectors. [`interfaces.md`](interfaces.md#commit-shields) gives the formats.

| Field            | Bytes | Value                                                                    |
| ---------------- | ----- | ------------------------------------------------------------------------ |
| `name`           |       | A unique sentence                                                        |
| `chainId`        |       | The chain ID, a decimal string                                           |
| `pool`           | 20    | The **Pool** address                                                     |
| `nonce`          |       | The **Pool** nonce of the result, a decimal string                       |
| `firstLeafIndex` |       | The leaf index of the first commitment, a JSON number                    |
| `shields`        |       | The public data of each **Shield** from its `ShieldQueued` event (below) |
| `commitments`    | 48    | One note commitment for each shield, in order                            |
| `proofHash`      | 32    | `keccak256` of the shield IDs as 32-byte words                           |
| `publicData`     | any   | `abi.encode(uint256[] shieldIds, bytes[] commitments, bytes[] memos)`    |
| `oldRoot`        | 48    | The root before the result                                               |
| `newRoot`        | 48    | The root after the result                                                |
| `digest`         | 32    | The signed result digest with kind `commitShields`                       |

Each item of `shields` has `shieldId` (a decimal string), `asset` (a JSON number), `netAmount` (`quote.netAmount`, a decimal string), `hiddenOwner` (48 bytes) and `memo` (101 bytes).

The TypeScript test recomputes every commitment with `commitmentFromHidden` and every root with `hiddenOwner` compression of `@orbinum/crypto`, from the shields alone, and checks `proofHash`, `publicData` and `digest` with viem. The Foundry test `contracts/test/pool/GhostPoolCommitShields.t.sol` shields, approves and commits with these results, and checks the events and the digest of the **Pool**. Read the file in Solidity with `contracts/test/utils/CommitShieldsVectors.sol`.

## Suite `admin-actions`

`GhostAdmin` actions, signed with a test SLH-DSA-SHA2-128s **Admin** key. All vectors are for chain 31337 and a `GhostAdmin` at `0x5eed0000000000000000000000000000000000ad`. [`interfaces.md`](interfaces.md#admin) gives the digest.

| Field        | Bytes | Value                                                                                         |
| ------------ | ----- | --------------------------------------------------------------------------------------------- |
| `name`       |       | A unique sentence                                                                             |
| `chainId`    |       | The chain id, a decimal string                                                                |
| `admin`      | 20    | The address of `GhostAdmin`                                                                   |
| `nonce`      |       | The nonce, a decimal string. Each vector has its own nonce (1 to 9).                          |
| `action`     |       | The action kind, for example `"setLimits"`                                                    |
| `code`       |       | The action number of the `AdminAction` enum, a JSON number                                    |
| `data`       |       | The ABI-encoded parameters of the action (empty for pause and unpause)                        |
| `digest`     | 32    | The signed digest. For a scheduled change, it is also the `actionId`.                         |
| `seed`       | 48    | The key generation seed (`0x0a` × 48). It is a public test seed. Never use it for real funds. |
| `publicKey`  | 32    | The public key                                                                                |
| `signature`  | 7856  | A deterministic signature (FIPS 205 with an empty context)                                    |
| `precompile` | 20    | `0x786c617965720000000000000000000000000101` (SLH-DSA)                                        |
| `input`      | 7920  | The precompile input: `publicKey ‖ digest ‖ signature`                                        |
| `output`     | 32    | The precompile result: `0x00…01`                                                              |

The actions are: pause, unpause, new limits (0.2, 50 and 1,000), a **Protocol fee** of 20 basis points, the approval of a second test token at `0x5eed…70c2`, the removal of the first test token at `0x5eed…70c1`, the **Committee** keys of the `committee-signatures` test seeds (0x11, 0x12, 0x13), a **Screener** key from the test seed 0x21, and a cancel of the new limits.

The TypeScript test checks each digest, each signature and each input against the X Layer PQ SDK (`xlayer-pqc`). The Foundry tests in `contracts/test/admin/` deploy `GhostAdmin` at the vector address and run each action. Read the file in Solidity with `contracts/test/utils/AdminActionVectors.sol`. Its `installStub(vectors)` puts an SLH-DSA stub that accepts these inputs at the precompile address.

## Precompile stub for local chains

Local chains do not have the X Layer precompiles. Contract tests put a stub at the 2 precompile addresses. The stub:

- returns the 32-byte word 1 only for an `input` that is in the vectors, and the word 0 for all other input,
- never reverts, also for empty input, input of the wrong length and calls with value, like the real precompiles.

The stub does not copy the gas cost of the real precompiles (9,006 gas for ML-DSA-65 with a 32-byte message, 30,000 gas for SLH-DSA). Do not test exact gas against it. When a real precompile gets less gas than its cost, the call fails with empty return data. The stub does not copy this, so test that path on testnet.

Install it in the `setUp` of a Foundry test:

```solidity
import {PrecompileStubs} from "./utils/PrecompileStub.sol";
import {PrecompileVectors} from "./utils/PrecompileVectors.sol";

function setUp() public {
    PrecompileStubs.install(PrecompileVectors.read());
}
```

Foundry can read `vectors/` because `contracts/foundry.toml` gives read access to `../vectors`.

## Read vectors in TypeScript

`@ghostbags/crypto` exports a parser for each suite. It returns a `Result`:

```ts
import { readFileSync } from "node:fs";
import { parsePrecompileSignatureVectors } from "@ghostbags/crypto";

const vectors = parsePrecompileSignatureVectors(
  readFileSync("vectors/precompile-signatures.json", "utf8"),
);
```

An error is a `VectorFileJsonError` (the text is not JSON) or a `VectorFileShapeError`. The `path` of a `VectorFileShapeError` names the bad field, for example `suite`, `vectors[0]` or `vectors[2].name` (a name that is not unique). The path `$` means that the file is not a JSON object.

## Add a suite

1. In `packages/crypto/src/vectors/`, add a vector type, a type guard, the cases and a generator function. Use `parseVectorFile` from `file.ts` to export a parser for the suite.
2. Add the file to `packages/crypto/scripts/write-vectors.ts` and run `vp run @ghostbags/crypto#vectors`.
3. Add a table for the suite to this page.
4. Read the file in the contract tests and in the SDK tests.
