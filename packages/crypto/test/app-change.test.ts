import { encodePacked, keccak256 } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { APP_CHANGE_TAG, appChangeDigest, encodeAppChange } from "../src/index.ts";
import type { AppChangeFields } from "../src/index.ts";

const FIELDS: AppChangeFields = {
  chainId: 1952n,
  ghostPass: "0x5eed0000000000000000000000000000000000a1",
  appId: 1n,
  feeRecipient: "0x00000000000000000000000000000000000fee02",
  feeBps: 10,
  nonce: 1n,
};

const independentEncoding = (fields: AppChangeFields) =>
  encodePacked(
    ["string", "bytes32", "uint256", "address", "uint16", "uint256"],
    [
      "GhostBags.v1.changeApp",
      keccak256(
        encodePacked(
          ["string", "uint256", "address"],
          ["GhostBags.v1", fields.chainId, fields.ghostPass],
        ),
      ),
      fields.appId,
      fields.feeRecipient,
      fields.feeBps,
      fields.nonce,
    ],
  );

const fieldOf = (fields: AppChangeFields): string | undefined =>
  appChangeDigest(fields).match({
    ok: () => undefined,
    err: (error) => error.field,
  });

describe("appChangeDigest", () => {
  it("packs the tag, the GhostPass domain and every change field", () => {
    const encoded = encodeAppChange(FIELDS).unwrap();

    expect(APP_CHANGE_TAG).toBe("GhostBags.v1.changeApp");
    expect(encoded).toBe(independentEncoding(FIELDS));
    expect((encoded.length - 2) / 2).toBe(22 + 32 + 32 + 20 + 2 + 32);
  });

  it("is the keccak256 of the packed input", () => {
    expect(appChangeDigest(FIELDS).unwrap()).toBe(keccak256(independentEncoding(FIELDS)));
  });

  it("changes when any field changes", () => {
    const base = appChangeDigest(FIELDS).unwrap();
    const changed: ReadonlyArray<AppChangeFields> = [
      { ...FIELDS, chainId: 196n },
      { ...FIELDS, ghostPass: "0x5eed0000000000000000000000000000000000a2" },
      { ...FIELDS, appId: 2n },
      { ...FIELDS, feeRecipient: "0x00000000000000000000000000000000000fee01" },
      { ...FIELDS, feeBps: 11 },
      { ...FIELDS, nonce: 2n },
    ];

    expect(new Set([base, ...changed.map((f) => appChangeDigest(f).unwrap())]).size).toBe(7);
  });

  it("names the bad field", () => {
    expect(fieldOf({ ...FIELDS, chainId: -1n })).toBe("chainId");
    expect(fieldOf({ ...FIELDS, ghostPass: "0x1234" })).toBe("ghostPass");
    expect(fieldOf({ ...FIELDS, appId: 2n ** 256n })).toBe("appId");
    expect(fieldOf({ ...FIELDS, feeRecipient: "0x" })).toBe("feeRecipient");
    expect(fieldOf({ ...FIELDS, feeBps: 65_536 })).toBe("feeBps");
    expect(fieldOf({ ...FIELDS, feeBps: 0.5 })).toBe("feeBps");
    expect(fieldOf({ ...FIELDS, nonce: -1n })).toBe("nonce");
  });
});
