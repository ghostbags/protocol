import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { parseAppKeyVectors } from "@ghostbags/crypto";
import { deriveAppKey, isGhostBagsError, signWithAppKey } from "../src/index.ts";
import type { GhostBagsError } from "../src/index.ts";

const vector = parseAppKeyVectors(
  readFileSync(new URL("../../../vectors/app-keys.json", import.meta.url), "utf8"),
).match({
  ok: (vectors) => vectors[0] ?? expect.fail("the app-keys vectors are empty"),
  err: (error) => expect.fail(error.message),
});

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex.slice(2), "hex"));

const hex = (value: Uint8Array): string => `0x${Buffer.from(value).toString("hex")}`;

const thrownBy = (run: () => void): Promise<GhostBagsError> =>
  Promise.resolve()
    .then(run)
    .then(
      () => expect.fail("the helper should throw"),
      (error: unknown) =>
        isGhostBagsError(error) ? error : expect.fail("the error is not a Ghost Bags error"),
    );

describe("deriveAppKey", () => {
  it("derives the App key of the app-keys vectors", () => {
    const key = deriveAppKey(bytes(vector.bagSeed), vector.index);

    expect(key.index).toBe(0);
    expect(hex(key.seed)).toBe(vector.seed);
    expect(hex(key.publicKey)).toBe(vector.publicKey);
  });

  it("throws a Ghost Bags error for a bag seed that is not 32 bytes", async () => {
    const error = await thrownBy(() => deriveAppKey(new Uint8Array(31), 0));

    expect(error).toMatchObject({ _tag: "InvalidBagSeedError", length: 31 });
  });

  it("throws a Ghost Bags error for a key number that is not a u32", async () => {
    const error = await thrownBy(() => deriveAppKey(bytes(vector.bagSeed), -1));

    expect(error).toMatchObject({ _tag: "InvalidAppKeyIndexError", index: -1 });
  });
});

describe("signWithAppKey", () => {
  it("signs like the app-keys vectors and returns the precompile input", () => {
    const signed = signWithAppKey(deriveAppKey(bytes(vector.bagSeed), 0), bytes(vector.message));

    expect(hex(signed.signature)).toBe(vector.signature);
    expect(hex(signed.precompileInput)).toBe(vector.input);
  });

  it("throws a Ghost Bags error for a broken App key", async () => {
    const key = deriveAppKey(bytes(vector.bagSeed), 0);
    const error = await thrownBy(() =>
      signWithAppKey({ ...key, secretKey: new Uint8Array(3) }, bytes(vector.message)),
    );

    expect(error).toMatchObject({ _tag: "InvalidAppKeyError" });
  });
});
