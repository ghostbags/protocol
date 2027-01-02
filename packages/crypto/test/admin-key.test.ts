import { hexToBytes } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { encodeVerifyInput, keygenFromSeed, toHex, verify } from "xlayer-pqc/slh-dsa";
import {
  ADMIN_SEED_LENGTH,
  adminActionDigest,
  adminPublicKey,
  signAdminAction,
} from "../src/index.ts";
import type { AdminActionFields } from "../src/index.ts";

const SEED = new Uint8Array(48).fill(0x0a);

const FIELDS: AdminActionFields = {
  chainId: 31_337n,
  admin: "0x5eed0000000000000000000000000000000000ad",
  nonce: 1n,
  action: { kind: "pause" },
};

describe("admin key", () => {
  it("is the SLH-DSA-SHA2-128s key of a 48-byte seed", () => {
    expect(ADMIN_SEED_LENGTH).toBe(48);
    expect(adminPublicKey(SEED).unwrap()).toBe(toHex(keygenFromSeed(SEED).publicKey));
  });

  it("rejects a seed that does not have 48 bytes", () => {
    const result = adminPublicKey(new Uint8Array(32));

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidAdminSeedError",
      length: 32,
    });
  });

  it("signs the action digest so that the SLH-DSA precompile accepts it", () => {
    const signed = signAdminAction(SEED, FIELDS).unwrap();
    const publicKey = keygenFromSeed(SEED).publicKey;
    const digest = hexToBytes(adminActionDigest(FIELDS).unwrap());

    expect(signed.digest).toBe(adminActionDigest(FIELDS).unwrap());
    expect(signed.publicKey).toBe(toHex(publicKey));
    expect(hexToBytes(signed.signature)).toHaveLength(7856);
    expect(verify(publicKey, digest, hexToBytes(signed.signature))).toBe(true);
    expect(signed.input).toBe(
      toHex(encodeVerifyInput(publicKey, digest, hexToBytes(signed.signature))),
    );
  });

  it("reports the field of an action that it cannot encode", () => {
    const result = signAdminAction(SEED, { ...FIELDS, nonce: -1n });

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "DigestFieldError",
      field: "nonce",
    });
  });
});
