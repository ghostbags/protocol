import { hkdfSync } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  encodeVerifyInput,
  fromHex,
  keygenFromSeed,
  ML_DSA_PRECOMPILE_ADDRESS_HEX,
  signDeterministic,
  toHex,
  verifyInput,
} from "xlayer-pqc/ml-dsa";
import { describe, expect, it } from "vite-plus/test";
import {
  APP_KEY_CASES,
  appKeyVectorFile,
  formatVectorFile,
  parseAppKeyVectors,
} from "../src/index.ts";
import type { AppKeyVector } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/app-keys.json", import.meta.url);
const VALID = "0x0000000000000000000000000000000000000000000000000000000000000001";

const readVectors = (): ReadonlyArray<AppKeyVector> => {
  const result = parseAppKeyVectors(readFileSync(VECTOR_FILE, "utf8"));
  if (result.isErr()) {
    return expect.fail(result.error.message);
  }
  return result.value;
};

const named = (vectors: ReadonlyArray<AppKeyVector>) =>
  vectors.map((vector) => [vector.name, vector] as const);

describe("app key vectors", () => {
  const vectors = readVectors();

  it("is the output of the vector generator", () => {
    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(
      formatVectorFile(appKeyVectorFile(APP_KEY_CASES)),
    );
  });

  it("has keys of 2 bag seeds and of the first, second and last key number", () => {
    expect(new Set(vectors.map((vector) => vector.bagSeed)).size).toBe(2);
    expect(vectors.map((vector) => vector.index).toSorted((a, b) => a - b)).toEqual([
      0,
      1,
      2 ** 32 - 1,
    ]);
  });

  it.each(named(vectors))("%s has the HKDF-SHA-512 seed of its label", (_name, vector) => {
    const seed = hkdfSync(
      "sha512",
      fromHex(vector.bagSeed),
      fromHex(vector.salt),
      vector.label,
      32,
    );

    expect(vector.salt).toBe(toHex(new TextEncoder().encode("GhostBags.v1")));
    expect(vector.label).toBe(`ghostbags/app/mldsa/${vector.index}`);
    expect(vector.seed).toBe(toHex(new Uint8Array(seed)));
  });

  it.each(named(vectors))("%s matches the X Layer PQ SDK", (_name, vector) => {
    const { publicKey, secretKey } = keygenFromSeed(fromHex(vector.seed));
    const message = fromHex(vector.message);
    const signature = signDeterministic(secretKey, message);

    expect(vector.precompile).toBe(ML_DSA_PRECOMPILE_ADDRESS_HEX);
    expect(vector.publicKey).toBe(toHex(publicKey));
    expect(vector.signature).toBe(toHex(signature));
    expect(vector.input).toBe(toHex(encodeVerifyInput(publicKey, signature, message)));
    expect(vector.output).toBe(VALID);
    expect(verifyInput(fromHex(vector.input))).toBe(true);
  });
});

describe("parseAppKeyVectors", () => {
  it("rejects a file of another suite", () => {
    const json = formatVectorFile({ ...appKeyVectorFile([]), suite: "precompile-signatures" });
    const result = parseAppKeyVectors(json);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "VectorFileShapeError",
      path: "suite",
    });
  });

  it("names the vector that has a bad key number", () => {
    const file: unknown = JSON.parse(readFileSync(VECTOR_FILE, "utf8"));
    const json = JSON.stringify(file, (key, value: unknown) => (key === "index" ? "0" : value));
    const result = parseAppKeyVectors(json);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "VectorFileShapeError",
      path: "vectors[0]",
    });
  });
});
