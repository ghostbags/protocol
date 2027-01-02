import { readFileSync } from "node:fs";
import { decodeAbiParameters, encodePacked, keccak256 } from "viem";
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
  formatVectorFile,
  parseScreeningBatchVectors,
  SCREENING_BATCH_CASES,
  screeningBatchVectorFile,
} from "../src/index.ts";
import type { ScreeningBatchVector } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/screening-batches.json", import.meta.url);
const VALID = "0x0000000000000000000000000000000000000000000000000000000000000001";
const DECISION_BYTE = { approve: 1, reject: 2 } as const;

const readVectors = (): ReadonlyArray<ScreeningBatchVector> =>
  parseScreeningBatchVectors(readFileSync(VECTOR_FILE, "utf8")).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

const named = (vectors: ReadonlyArray<ScreeningBatchVector>) =>
  vectors.map((vector) => [vector.name, vector] as const);

const independentDigest = (vector: ScreeningBatchVector) =>
  keccak256(
    encodePacked(
      ["string", "bytes32", "uint8", "bytes32"],
      [
        "GhostBags.v1.screen",
        keccak256(
          encodePacked(
            ["string", "uint256", "address"],
            ["GhostBags.v1", BigInt(vector.chainId), vector.pool],
          ),
        ),
        DECISION_BYTE[vector.decision],
        keccak256(encodePacked(["uint256[]"], [vector.shieldIds.map(BigInt)])),
      ],
    ),
  );

describe("screening batch vectors", () => {
  const vectors = readVectors();

  it("is the output of the vector generator", () => {
    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(
      formatVectorFile(screeningBatchVectorFile(SCREENING_BATCH_CASES)),
    );
  });

  it("has approvals and rejects of one and of two shields, all from one Screener key", () => {
    expect(vectors.map((vector) => [vector.decision, vector.shieldIds])).toEqual([
      ["approve", ["1", "2"]],
      ["approve", ["1"]],
      ["reject", ["1"]],
      ["reject", ["1", "2"]],
    ]);
    expect(new Set(vectors.map((vector) => vector.keyHash)).size).toBe(1);
  });

  it.each(named(vectors))("%s signs the screening digest of its batch", (_name, vector) => {
    expect(vector.digest).toBe(independentDigest(vector));
    expect(vector.keyHash).toBe(keccak256(vector.publicKey));
  });

  it.each(named(vectors))("%s matches the X Layer PQ SDK", (_name, vector) => {
    const { publicKey, secretKey } = keygenFromSeed(fromHex(vector.seed));
    const message = fromHex(vector.digest);
    const signature = signDeterministic(secretKey, message);

    expect(vector.precompile).toBe(ML_DSA_PRECOMPILE_ADDRESS_HEX);
    expect(vector.publicKey).toBe(toHex(publicKey));
    expect(vector.signature).toBe(toHex(signature));
    expect(vector.input).toBe(toHex(encodeVerifyInput(publicKey, signature, message)));
    expect(vector.output).toBe(VALID);
    expect(verifyInput(fromHex(vector.input))).toBe(true);
  });

  it.each(named(vectors))(
    "%s has the pool argument abi.encode(publicKey, signature)",
    (_name, vector) => {
      expect(
        decodeAbiParameters([{ type: "bytes" }, { type: "bytes" }], vector.screenerSignature),
      ).toEqual([vector.publicKey, vector.signature]);
    },
  );
});

describe("parseScreeningBatchVectors", () => {
  it("rejects a file of another suite", () => {
    const json = formatVectorFile({ ...screeningBatchVectorFile([]), suite: "app-keys" });

    expect(parseScreeningBatchVectors(json).isErr()).toBe(true);
  });

  it("names the vector that has an unknown decision", () => {
    const file: unknown = JSON.parse(readFileSync(VECTOR_FILE, "utf8"));
    const json = JSON.stringify(file, (key, value: unknown) =>
      key === "decision" ? "maybe" : value,
    );
    const result = parseScreeningBatchVectors(json);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "VectorFileShapeError",
      path: "vectors[0]",
    });
  });
});
