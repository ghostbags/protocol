import { encodePacked, keccak256 } from "viem";
import { describe, expect, it } from "vite-plus/test";
import {
  APP_REGISTRATION_TAG,
  appRegistrationDigest,
  encodeAppRegistration,
} from "../src/index.ts";
import type { AppRegistrationFields } from "../src/index.ts";

const FIELDS: AppRegistrationFields = {
  chainId: 1952n,
  ghostPass: "0x5eed0000000000000000000000000000000000a1",
  holder: "0x00000000000000000000000000000000000b0b01",
  name: "Example Wallet",
  feeRecipient: "0x00000000000000000000000000000000000fee01",
  feeBps: 30,
  nonce: 0n,
};

const independentEncoding = (fields: AppRegistrationFields) =>
  encodePacked(
    ["string", "bytes32", "address", "bytes32", "address", "uint16", "uint256"],
    [
      "GhostBags.v1.registerApp",
      keccak256(
        encodePacked(
          ["string", "uint256", "address"],
          ["GhostBags.v1", fields.chainId, fields.ghostPass],
        ),
      ),
      fields.holder,
      keccak256(new TextEncoder().encode(fields.name)),
      fields.feeRecipient,
      fields.feeBps,
      fields.nonce,
    ],
  );

const fieldOf = (fields: AppRegistrationFields): string | undefined =>
  appRegistrationDigest(fields).match({
    ok: () => undefined,
    err: (error) => error.field,
  });

describe("appRegistrationDigest", () => {
  it("packs the tag, the GhostPass domain and every registration field", () => {
    const encoded = encodeAppRegistration(FIELDS).unwrap();

    expect(APP_REGISTRATION_TAG).toBe("GhostBags.v1.registerApp");
    expect(encoded).toBe(independentEncoding(FIELDS));
    expect((encoded.length - 2) / 2).toBe(24 + 32 + 20 + 32 + 20 + 2 + 32);
  });

  it("is the keccak256 of the packed input", () => {
    expect(appRegistrationDigest(FIELDS).unwrap()).toBe(keccak256(independentEncoding(FIELDS)));
  });

  it("hashes the name as UTF-8", () => {
    const fields = { ...FIELDS, name: "Brieftasche für Geister" };

    expect(appRegistrationDigest(fields).unwrap()).toBe(keccak256(independentEncoding(fields)));
  });

  it("changes when any field changes", () => {
    const base = appRegistrationDigest(FIELDS).unwrap();
    const changed: ReadonlyArray<AppRegistrationFields> = [
      { ...FIELDS, chainId: 196n },
      { ...FIELDS, ghostPass: "0x5eed0000000000000000000000000000000000a2" },
      { ...FIELDS, holder: "0x00000000000000000000000000000000000b0b02" },
      { ...FIELDS, name: "Example Wallet 2" },
      { ...FIELDS, feeRecipient: "0x00000000000000000000000000000000000fee02" },
      { ...FIELDS, feeBps: 29 },
      { ...FIELDS, nonce: 1n },
    ];

    expect(new Set([base, ...changed.map((f) => appRegistrationDigest(f).unwrap())]).size).toBe(8);
  });

  it("names the bad field", () => {
    expect(fieldOf({ ...FIELDS, chainId: -1n })).toBe("chainId");
    expect(fieldOf({ ...FIELDS, ghostPass: "0x1234" })).toBe("ghostPass");
    expect(fieldOf({ ...FIELDS, holder: "0x5EED0000000000000000000000000000000000a1" })).toBe(
      "holder",
    );
    expect(fieldOf({ ...FIELDS, feeRecipient: "0x" })).toBe("feeRecipient");
    expect(fieldOf({ ...FIELDS, feeBps: 65_536 })).toBe("feeBps");
    expect(fieldOf({ ...FIELDS, feeBps: 1.5 })).toBe("feeBps");
    expect(fieldOf({ ...FIELDS, feeBps: -1 })).toBe("feeBps");
    expect(fieldOf({ ...FIELDS, nonce: 2n ** 256n })).toBe("nonce");
  });
});
