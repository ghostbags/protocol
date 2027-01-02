import { decodeAbiParameters, encodePacked, keccak256 } from "viem";
import { describe, expect, it } from "vite-plus/test";
import {
  ACCOUNT_EXECUTE_TAG,
  accountExecuteDigest,
  accountExecuteSignature,
  encodeAccountExecute,
} from "../src/index.ts";
import type { AccountExecuteFields } from "../src/index.ts";

const FIELDS: AccountExecuteFields = {
  chainId: 1952n,
  account: "0xacc0000000000000000000000000000000000001",
  call: {
    to: "0x00000000000000000000000000000000000b0b01",
    value: 5n,
    data: "0xa9059cbb0000",
  },
  nonce: 3n,
};

const independentEncoding = (fields: AccountExecuteFields) =>
  encodePacked(
    ["string", "bytes32", "address", "uint256", "bytes32", "uint256"],
    [
      "GhostBags.v1.execute",
      keccak256(
        encodePacked(
          ["string", "uint256", "address"],
          ["GhostBags.v1", fields.chainId, fields.account],
        ),
      ),
      fields.call.to,
      fields.call.value,
      keccak256(fields.call.data),
      fields.nonce,
    ],
  );

const fieldOf = (fields: AccountExecuteFields): string | undefined =>
  accountExecuteDigest(fields).match({
    ok: () => undefined,
    err: (error) => error.field,
  });

describe("accountExecuteDigest", () => {
  it("packs the tag, the GhostAccount domain, the call and the nonce", () => {
    const encoded = encodeAccountExecute(FIELDS).unwrap();

    expect(ACCOUNT_EXECUTE_TAG).toBe("GhostBags.v1.execute");
    expect(encoded).toBe(independentEncoding(FIELDS));
    expect((encoded.length - 2) / 2).toBe(20 + 32 + 20 + 32 + 32 + 32);
  });

  it("is the keccak256 of the packed input", () => {
    expect(accountExecuteDigest(FIELDS).unwrap()).toBe(keccak256(independentEncoding(FIELDS)));
  });

  it("changes with each field", () => {
    const changed: ReadonlyArray<AccountExecuteFields> = [
      FIELDS,
      { ...FIELDS, chainId: 196n },
      { ...FIELDS, account: "0xacc0000000000000000000000000000000000002" },
      { ...FIELDS, call: { ...FIELDS.call, to: "0x00000000000000000000000000000000000b0b02" } },
      { ...FIELDS, call: { ...FIELDS.call, value: 6n } },
      { ...FIELDS, call: { ...FIELDS.call, data: "0xa9059cbb0001" } },
      { ...FIELDS, nonce: 4n },
    ];
    const digests = changed.map((fields) => accountExecuteDigest(fields).unwrap());

    expect(new Set(digests).size).toBe(7);
  });

  it("hashes empty call data", () => {
    const fields = { ...FIELDS, call: { ...FIELDS.call, data: "0x" } } as const;

    expect(accountExecuteDigest(fields).unwrap()).toBe(keccak256(independentEncoding(fields)));
  });

  it.each([
    ["account", { ...FIELDS, account: "0x1234" }],
    ["to", { ...FIELDS, call: { ...FIELDS.call, to: "0xnot-an-address" } }],
    ["value", { ...FIELDS, call: { ...FIELDS.call, value: -1n } }],
    ["data", { ...FIELDS, call: { ...FIELDS.call, data: "0xabc" } }],
    ["nonce", { ...FIELDS, nonce: 2n ** 256n }],
    ["chainId", { ...FIELDS, chainId: -1n }],
  ] as const)("rejects a bad %s", (field, fields) => {
    expect(fieldOf(fields)).toBe(field);
  });
});

describe("accountExecuteSignature", () => {
  it("is the ABI encoding of the public key and the ML-DSA-65 signature", () => {
    const publicKey = new Uint8Array(1952).fill(1);
    const signature = new Uint8Array(3309).fill(2);

    const encoded = accountExecuteSignature(publicKey, signature);

    expect(decodeAbiParameters([{ type: "bytes" }, { type: "bytes" }], encoded)).toEqual([
      `0x${"01".repeat(1952)}`,
      `0x${"02".repeat(3309)}`,
    ]);
  });
});
