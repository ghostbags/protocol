import { hkdfSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { decodeAbiParameters, encodePacked, keccak256 } from "viem";
import {
  encodeVerifyInput,
  fromHex,
  keygenFromSeed,
  signDeterministic,
  toHex,
  verifyInput,
} from "xlayer-pqc/ml-dsa";
import { describe, expect, it } from "vite-plus/test";
import {
  ACCOUNT_EXECUTE_CASES,
  accountExecuteVectorFile,
  formatVectorFile,
  parseAccountExecuteVectors,
} from "../src/index.ts";
import type { AccountExecuteVector } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/account-executes.json", import.meta.url);

const readVectors = (): ReadonlyArray<AccountExecuteVector> =>
  parseAccountExecuteVectors(readFileSync(VECTOR_FILE, "utf8")).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

const named = (vectors: ReadonlyArray<AccountExecuteVector>) =>
  vectors.map((vector) => [vector.name, vector] as const);

const independentEncoding = (vector: AccountExecuteVector) =>
  encodePacked(
    ["string", "bytes32", "address", "uint256", "bytes32", "uint256"],
    [
      "GhostBags.v1.execute",
      keccak256(
        encodePacked(
          ["string", "uint256", "address"],
          ["GhostBags.v1", BigInt(vector.chainId), vector.account],
        ),
      ),
      vector.to,
      BigInt(vector.value),
      keccak256(vector.data),
      BigInt(vector.nonce),
    ],
  );

describe("account-executes vectors", () => {
  const vectors = readVectors();

  it("are the same as the generator output", () => {
    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(
      formatVectorFile(accountExecuteVectorFile(ACCOUNT_EXECUTE_CASES)),
    );
  });

  it("have 2 calls in a row of one account, and a call of the last key number", () => {
    const first = vectors.filter((vector) => vector.account === vectors[0]?.account);

    expect(first.map((vector) => vector.nonce)).toEqual(["0", "1"]);
    expect(vectors.map((vector) => vector.accountKeyIndex)).toContain(2 ** 32 - 1);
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
    expect(vector.label).toBe(`ghostbags/account/mldsa/${vector.accountKeyIndex}`);
    expect(vector.accountKeySeed).toBe(toHex(new Uint8Array(seed)));
  });

  it.each(named(vectors))("%s matches an independent packed encoding", (_name, vector) => {
    expect(vector.encoded).toBe(independentEncoding(vector));
    expect(vector.digest).toBe(keccak256(independentEncoding(vector)));
    expect(vector.publicKeyHash).toBe(keccak256(vector.publicKey));
  });

  it.each(named(vectors))("%s signs like the X Layer PQ SDK", (_name, vector) => {
    const { publicKey, secretKey } = keygenFromSeed(fromHex(vector.accountKeySeed));
    const signature = signDeterministic(secretKey, fromHex(vector.digest));
    const input = encodeVerifyInput(publicKey, signature, fromHex(vector.digest));

    expect(vector.publicKey).toBe(toHex(publicKey));
    expect(vector.mlDsaSignature).toBe(toHex(signature));
    expect(vector.input).toBe(toHex(input));
    expect(verifyInput(input)).toBe(true);
  });

  it.each(named(vectors))("%s has the signature argument of execute", (_name, vector) => {
    expect(decodeAbiParameters([{ type: "bytes" }, { type: "bytes" }], vector.signature)).toEqual([
      vector.publicKey,
      vector.mlDsaSignature,
    ]);
  });

  it("rejects a vector with a nonce that is not a decimal", () => {
    const json = readFileSync(VECTOR_FILE, "utf8").replace('"nonce": "0"', '"nonce": "0x0"');

    const parsed = parseAccountExecuteVectors(json);

    expect(parsed.isErr() && parsed.error._tag).toBe("VectorFileShapeError");
  });
});
