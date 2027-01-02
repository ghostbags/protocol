import { readFileSync } from "node:fs";
import { encodePacked, keccak256 } from "viem";
import { encodeVerifyInput, fromHex, keygenFromSeed, verifyInput } from "xlayer-pqc/ml-dsa";
import { describe, expect, it } from "vite-plus/test";
import {
  APP_CHANGE_CASES,
  appChangeVectorFile,
  formatVectorFile,
  parseAppChangeVectors,
  parseAppRegistrationVectors,
} from "../src/index.ts";
import type { AppChangeVector } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/app-changes.json", import.meta.url);
const REGISTRATIONS_FILE = new URL("../../../vectors/app-registrations.json", import.meta.url);

const readVectors = (): ReadonlyArray<AppChangeVector> =>
  parseAppChangeVectors(readFileSync(VECTOR_FILE, "utf8")).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

const named = (vectors: ReadonlyArray<AppChangeVector>) =>
  vectors.map((vector) => [vector.name, vector] as const);

const independentEncoding = (vector: AppChangeVector) =>
  encodePacked(
    ["string", "bytes32", "uint256", "address", "uint16", "uint256"],
    [
      "GhostBags.v1.changeApp",
      keccak256(
        encodePacked(
          ["string", "uint256", "address"],
          ["GhostBags.v1", BigInt(vector.chainId), vector.ghostPass],
        ),
      ),
      BigInt(vector.appId),
      vector.feeRecipient,
      vector.feeBps,
      BigInt(vector.nonce),
    ],
  );

const registeredKeys = (): ReadonlyArray<string> =>
  parseAppRegistrationVectors(readFileSync(REGISTRATIONS_FILE, "utf8")).match({
    ok: (vectors) => vectors.map((vector) => vector.publicKeyHash),
    err: (error) => expect.fail(error.message),
  });

describe("app-changes vectors", () => {
  const vectors = readVectors();

  it("are the same as the generator output", () => {
    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(
      formatVectorFile(appChangeVectorFile(APP_CHANGE_CASES)),
    );
  });

  it("change App 1 with nonces 1 to 3, a fee over the limit and another App key", () => {
    expect(vectors.map((vector) => [vector.appId, vector.nonce, vector.feeBps])).toEqual([
      ["1", "1", 10],
      ["1", "2", 20],
      ["1", "3", 20],
      ["1", "3", 5],
      ["1", "1", 31],
      ["1", "1", 0],
    ]);
    expect(new Set(vectors.map((vector) => vector.publicKeyHash)).size).toBe(2);
  });

  it("sign with the App keys of the app-registrations vectors", () => {
    const known = registeredKeys();

    expect(vectors.every((vector) => known.includes(vector.publicKeyHash))).toBe(true);
  });

  it.each(named(vectors))("match an independent packed encoding: %s", (_name, vector) => {
    expect({ encoded: vector.encoded, digest: vector.digest }).toEqual({
      encoded: independentEncoding(vector),
      digest: keccak256(independentEncoding(vector)),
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

  it("reject a vector with an App ID that is not a decimal string", () => {
    const json = readFileSync(VECTOR_FILE, "utf8").replace('"appId": "1"', '"appId": 1');

    const parsed = parseAppChangeVectors(json);

    expect(parsed.isErr() && parsed.error._tag).toBe("VectorFileShapeError");
  });
});
