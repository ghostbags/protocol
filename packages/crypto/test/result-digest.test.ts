import { encodePacked, keccak256 } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { proofChainDomain, resultDigest } from "../src/index.ts";
import type { SignedResultFields } from "../src/index.ts";

const POOL = "0x00000000000000000000000000000000000a11ce";

describe("proofChainDomain", () => {
  it("hashes the tag, the chain id and the pool address, packed", () => {
    const expected = keccak256(
      encodePacked(["string", "uint256", "address"], ["GhostBags.v1", 1952n, POOL]),
    );

    const domain = proofChainDomain({ chainId: 1952n, pool: POOL });

    expect(domain.isOk() && domain.value).toBe(expected);
  });
});

const FIELDS: SignedResultFields = {
  chainId: 1952n,
  pool: POOL,
  kind: "commitShields",
  proofHash: `0x${"11".repeat(32)}`,
  publicData: "0xc0ffee",
  oldRoot: `0x${"22".repeat(48)}`,
  newRoot: `0x${"33".repeat(48)}`,
  nonce: 7n,
};

const packedDigest = (fields: SignedResultFields, kindByte: number) =>
  keccak256(
    encodePacked(
      ["string", "uint256", "address", "uint8", "bytes32", "bytes32", "bytes", "bytes", "uint256"],
      [
        "GhostBags.v1",
        fields.chainId,
        fields.pool,
        kindByte,
        fields.proofHash,
        keccak256(fields.publicData),
        fields.oldRoot,
        fields.newRoot,
        fields.nonce,
      ],
    ),
  );

describe("resultDigest", () => {
  it("packs a commitShields result with kind byte 1", () => {
    const digest = resultDigest(FIELDS);

    expect(digest.isOk() && digest.value).toBe(packedDigest(FIELDS, 1));
  });

  it("packs a transact result with kind byte 0", () => {
    const fields: SignedResultFields = { ...FIELDS, kind: "transact" };

    const digest = resultDigest(fields);

    expect(digest.isOk() && digest.value).toBe(packedDigest(fields, 0));
  });
});

const ONE_FIELD_CHANGED: ReadonlyArray<readonly [string, Partial<SignedResultFields>]> = [
  ["chainId", { chainId: 196n }],
  ["pool", { pool: "0x00000000000000000000000000000000000b0b00" }],
  ["kind", { kind: "transact" }],
  ["proofHash", { proofHash: `0x${"11".repeat(31)}10` }],
  ["publicData", { publicData: "0xc0ffef" }],
  ["publicData length", { publicData: "0xc0ffee00" }],
  ["oldRoot", { oldRoot: `0x${"22".repeat(47)}23` }],
  ["newRoot", { newRoot: `0x${"33".repeat(47)}32` }],
  ["nonce", { nonce: 8n }],
];

const digestOf = (fields: SignedResultFields) =>
  resultDigest(fields).match({
    ok: (digest) => digest,
    err: (error) => expect.fail(error.message),
  });

describe("a change in one field", () => {
  it.each(ONE_FIELD_CHANGED)("changes the digest (%s)", (_field, change) => {
    expect(digestOf({ ...FIELDS, ...change })).not.toBe(digestOf(FIELDS));
  });

  it("gives a different digest for every changed field", () => {
    const digests = ONE_FIELD_CHANGED.map(([, change]) => digestOf({ ...FIELDS, ...change }));

    expect(new Set([digestOf(FIELDS), ...digests]).size).toBe(ONE_FIELD_CHANGED.length + 1);
  });
});

const BAD_FIELDS: ReadonlyArray<readonly [string, Partial<SignedResultFields>]> = [
  ["chainId", { chainId: -1n }],
  ["pool", { pool: "0x00000000000000000000000000000000000a11c" }],
  ["pool", { pool: "0x00000000000000000000000000000000000a11CE" }],
  ["proofHash", { proofHash: `0x${"11".repeat(31)}` }],
  ["publicData", { publicData: "0xc0ffe" }],
  ["oldRoot", { oldRoot: `0x${"22".repeat(32)}` }],
  ["newRoot", { newRoot: `0x${"33".repeat(49)}` }],
  ["nonce", { nonce: 2n ** 256n }],
];

describe("a bad field", () => {
  it.each(BAD_FIELDS)("returns a DigestFieldError for %s", (field, change) => {
    const digest = resultDigest({ ...FIELDS, ...change });

    expect(digest.isErr() && { tag: digest.error._tag, field: digest.error.field }).toEqual({
      tag: "DigestFieldError",
      field,
    });
  });

  it("accepts an EIP-55 checksum pool address and gives the same digest", () => {
    const checksummed = "0x00000000000000000000000000000000000A11cE";

    expect(digestOf({ ...FIELDS, pool: checksummed })).toBe(digestOf(FIELDS));
  });
});

describe("proofChainDomain with a bad field", () => {
  it("returns a DigestFieldError for a chain id above 2^256 - 1", () => {
    const domain = proofChainDomain({ chainId: 2n ** 256n, pool: POOL });

    expect(domain.isErr() && domain.error.field).toBe("chainId");
  });
});
