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
  COMMITTEE_SIGNATURE_CASES,
  committeeSignatureVectorFile,
  formatVectorFile,
  parseCommitteeSignatureVectors,
  parseResultDigestVectors,
} from "../src/index.ts";
import type { CommitteeSignatureVector } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/committee-signatures.json", import.meta.url);
const RESULT_FILE = new URL("../../../vectors/result-digests.json", import.meta.url);
const VALID = "0x0000000000000000000000000000000000000000000000000000000000000001";

const readVectors = (): ReadonlyArray<CommitteeSignatureVector> =>
  parseCommitteeSignatureVectors(readFileSync(VECTOR_FILE, "utf8")).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

const resultDigest = (name: string) =>
  parseResultDigestVectors(readFileSync(RESULT_FILE, "utf8")).match({
    ok: (vectors) => vectors.find((vector) => vector.name === name)?.digest,
    err: (error) => expect.fail(error.message),
  });

const named = (vectors: ReadonlyArray<CommitteeSignatureVector>) =>
  vectors.map((vector) => [vector.name, vector] as const);

describe("committee signature vectors", () => {
  const vectors = readVectors();

  it("is the output of the vector generator", () => {
    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(
      formatVectorFile(committeeSignatureVectorFile(COMMITTEE_SIGNATURE_CASES)),
    );
  });

  it("has one signature of each of the 3 nodes with 3 different keys", () => {
    expect(vectors.map((vector) => vector.node)).toEqual([1, 2, 3]);
    expect(new Set(vectors.map((vector) => vector.keyHash)).size).toBe(3);
  });

  it.each(named(vectors))("%s signs the digest of its result vector", (_name, vector) => {
    expect(vector.message).toBe(resultDigest(vector.result));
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

describe("parseCommitteeSignatureVectors", () => {
  it("rejects a file of another suite", () => {
    const json = formatVectorFile({ ...committeeSignatureVectorFile([]), suite: "app-keys" });

    expect(parseCommitteeSignatureVectors(json).isErr()).toBe(true);
  });

  it("names the vector that has a node outside 1 to 3", () => {
    const file: unknown = JSON.parse(readFileSync(VECTOR_FILE, "utf8"));
    const json = JSON.stringify(file, (key, value: unknown) => (key === "node" ? 4 : value));
    const result = parseCommitteeSignatureVectors(json);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "VectorFileShapeError",
      path: "vectors[0]",
    });
  });
});
