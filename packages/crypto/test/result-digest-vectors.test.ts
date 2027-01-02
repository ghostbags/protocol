import { readFileSync } from "node:fs";
import { encodePacked, keccak256 } from "viem";
import { describe, expect, it } from "vite-plus/test";
import {
  formatVectorFile,
  parseResultDigestVectors,
  RESULT_DIGEST_CASES,
  resultDigestVectorFile,
} from "../src/index.ts";
import type { ResultDigestVector } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/result-digests.json", import.meta.url);

const readVectors = (): ReadonlyArray<ResultDigestVector> =>
  parseResultDigestVectors(readFileSync(VECTOR_FILE, "utf8")).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

const KIND_BYTE = { transact: 0, commitShields: 1 } as const;

const viemDomain = (vector: ResultDigestVector) =>
  keccak256(
    encodePacked(
      ["string", "uint256", "address"],
      ["GhostBags.v1", BigInt(vector.chainId), vector.pool],
    ),
  );

const viemEncoded = (vector: ResultDigestVector) =>
  encodePacked(
    ["string", "uint256", "address", "uint8", "bytes32", "bytes32", "bytes", "bytes", "uint256"],
    [
      "GhostBags.v1",
      BigInt(vector.chainId),
      vector.pool,
      KIND_BYTE[vector.kind],
      vector.proofHash,
      keccak256(vector.publicData),
      vector.oldRoot,
      vector.newRoot,
      BigInt(vector.nonce),
    ],
  );

describe("result-digests vectors", () => {
  it("are the same as the generator output", () => {
    const generated = formatVectorFile(resultDigestVectorFile(RESULT_DIGEST_CASES));

    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(generated);
  });

  it("have both kinds", () => {
    expect(new Set(readVectors().map((vector) => vector.kind))).toEqual(
      new Set(["transact", "commitShields"]),
    );
  });

  it.each(readVectors().map((vector) => [vector.name, vector] as const))(
    "match an independent packed encoding: %s",
    (_name, vector) => {
      expect({
        domain: vector.domain,
        publicDataHash: vector.publicDataHash,
        encoded: vector.encoded,
        digest: vector.digest,
      }).toEqual({
        domain: viemDomain(vector),
        publicDataHash: keccak256(vector.publicData),
        encoded: viemEncoded(vector),
        digest: keccak256(viemEncoded(vector)),
      });
    },
  );

  it("have a different digest in every vector", () => {
    const vectors = readVectors();

    expect(new Set(vectors.map((vector) => vector.digest)).size).toBe(vectors.length);
  });

  it("reject a vector with an unknown kind", () => {
    const json = readFileSync(VECTOR_FILE, "utf8").replace('"kind": "transact"', '"kind": "other"');

    const parsed = parseResultDigestVectors(json);

    expect(parsed.isErr() && parsed.error._tag).toBe("VectorFileShapeError");
  });
});
