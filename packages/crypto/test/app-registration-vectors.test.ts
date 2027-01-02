import { readFileSync } from "node:fs";
import { encodePacked, keccak256 } from "viem";
import { encodeVerifyInput, fromHex, keygenFromSeed, verifyInput } from "xlayer-pqc/ml-dsa";
import { describe, expect, it } from "vite-plus/test";
import {
  APP_REGISTRATION_CASES,
  appRegistrationVectorFile,
  formatVectorFile,
  parseAppRegistrationVectors,
} from "../src/index.ts";
import type { AppRegistrationVector } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/app-registrations.json", import.meta.url);
const APP_KEYS_FILE = new URL("../../../vectors/app-keys.json", import.meta.url);

const readVectors = (): ReadonlyArray<AppRegistrationVector> =>
  parseAppRegistrationVectors(readFileSync(VECTOR_FILE, "utf8")).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

const named = (vectors: ReadonlyArray<AppRegistrationVector>) =>
  vectors.map((vector) => [vector.name, vector] as const);

const independentEncoding = (vector: AppRegistrationVector) =>
  encodePacked(
    ["string", "bytes32", "address", "bytes32", "address", "uint16", "uint256"],
    [
      "GhostBags.v1.registerApp",
      keccak256(
        encodePacked(
          ["string", "uint256", "address"],
          ["GhostBags.v1", BigInt(vector.chainId), vector.ghostPass],
        ),
      ),
      vector.holder,
      keccak256(new TextEncoder().encode(vector.appName)),
      vector.feeRecipient,
      vector.feeBps,
      BigInt(vector.nonce),
    ],
  );

const appKeyPublicKeys = (): ReadonlyArray<string> =>
  [...readFileSync(APP_KEYS_FILE, "utf8").matchAll(/"publicKey": "(0x[0-9a-f]+)"/g)].map(
    ([, key]) => key ?? "",
  );

describe("app-registrations vectors", () => {
  const vectors = readVectors();

  it("are the same as the generator output", () => {
    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(
      formatVectorFile(appRegistrationVectorFile(APP_REGISTRATION_CASES)),
    );
  });

  it("have a fee at the limit, a zero fee, a fee over the limit and a reused key", () => {
    expect(vectors.map((vector) => vector.feeBps).toSorted((a, b) => a - b)).toEqual([
      0, 30, 30, 31,
    ]);
    expect(new Set(vectors.map((vector) => vector.publicKeyHash)).size).toBe(2);
  });

  it("sign with App keys from the app-keys vectors", () => {
    const known = appKeyPublicKeys();

    expect(vectors.every((vector) => known.includes(vector.publicKey))).toBe(true);
  });

  it.each(named(vectors))("match an independent packed encoding: %s", (_name, vector) => {
    expect({ encoded: vector.encoded, digest: vector.digest, nonce: vector.nonce }).toEqual({
      encoded: independentEncoding(vector),
      digest: keccak256(independentEncoding(vector)),
      nonce: "0",
    });
    expect(vector.publicKeyHash).toBe(keccak256(vector.publicKey));
  });

  it.each(named(vectors))("verify with xlayer-pqc: %s", (_name, vector) => {
    const input = encodeVerifyInput(
      fromHex(vector.publicKey),
      fromHex(vector.signature),
      fromHex(vector.digest),
    );

    expect(keygenFromSeed(fromHex(vector.appKeySeed)).publicKey).toEqual(fromHex(vector.publicKey));
    expect(input).toEqual(fromHex(vector.input));
    expect(verifyInput(input)).toBe(true);
  });

  it("reject a vector with a fee that is not a uint16", () => {
    const json = readFileSync(VECTOR_FILE, "utf8").replace('"feeBps": 0', '"feeBps": 70000');

    const parsed = parseAppRegistrationVectors(json);

    expect(parsed.isErr() && parsed.error._tag).toBe("VectorFileShapeError");
  });
});
