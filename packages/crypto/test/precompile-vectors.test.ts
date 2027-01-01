import { readFileSync } from "node:fs";
import {
  encodeVerifyInput as encodeMlDsaInput,
  fromHex,
  keygenFromSeed as mlDsaKeygen,
  ML_DSA_PRECOMPILE_ADDRESS_HEX,
  toHex,
  verifyInput as verifyMlDsaInput,
} from "xlayer-pqc/ml-dsa";
import {
  encodeVerifyInput as encodeSlhDsaInput,
  keygenFromSeed as slhDsaKeygen,
  SLH_DSA_PRECOMPILE_ADDRESS_HEX,
  verifyInput as verifySlhDsaInput,
} from "xlayer-pqc/slh-dsa";
import { describe, expect, it } from "vite-plus/test";
import {
  formatVectorFile,
  parsePrecompileSignatureVectors,
  PRECOMPILE_SIGNATURE_CASES,
  precompileSignatureVectorFile,
} from "../src/index.ts";
import type { PrecompileSignatureVector } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/precompile-signatures.json", import.meta.url);
const VALID = "0x0000000000000000000000000000000000000000000000000000000000000001";

const readVectors = (): ReadonlyArray<PrecompileSignatureVector> => {
  const result = parsePrecompileSignatureVectors(readFileSync(VECTOR_FILE, "utf8"));
  if (result.isErr()) {
    expect.fail(result.error.message);
  }
  return result.value;
};

const expectedFromSdk = (vector: PrecompileSignatureVector) => {
  switch (vector.scheme) {
    case "ml-dsa-65":
      return {
        address: ML_DSA_PRECOMPILE_ADDRESS_HEX,
        publicKey: toHex(mlDsaKeygen(fromHex(vector.seed)).publicKey),
        input: toHex(
          encodeMlDsaInput(
            fromHex(vector.publicKey),
            fromHex(vector.signature),
            fromHex(vector.message),
          ),
        ),
        verifies: verifyMlDsaInput,
      };
    case "slh-dsa-sha2-128s":
      return {
        address: SLH_DSA_PRECOMPILE_ADDRESS_HEX,
        publicKey: toHex(slhDsaKeygen(fromHex(vector.seed)).publicKey),
        input: toHex(
          encodeSlhDsaInput(
            fromHex(vector.publicKey),
            fromHex(vector.message),
            fromHex(vector.signature),
          ),
        ),
        verifies: verifySlhDsaInput,
      };
    default: {
      const unreachable: never = vector;
      return unreachable;
    }
  }
};

const withFlippedByte = (hex: string, index: number): Uint8Array =>
  fromHex(hex).map((byte, at) => (at === index ? byte ^ 0x01 : byte));

describe("precompile signature vectors", () => {
  const vectors = readVectors();

  it("is the output of the vector generator", () => {
    const generated = formatVectorFile(precompileSignatureVectorFile(PRECOMPILE_SIGNATURE_CASES));
    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(generated);
  });

  it("has a vector for each precompile", () => {
    expect(vectors.map((vector) => vector.scheme).toSorted()).toEqual([
      "ml-dsa-65",
      "slh-dsa-sha2-128s",
    ]);
  });

  it.each(vectors.map((vector) => [vector.name, vector] as const))(
    "%s matches the X Layer PQ SDK",
    (_name, vector) => {
      const expected = expectedFromSdk(vector);

      expect(vector.precompile).toBe(expected.address);
      expect(vector.publicKey).toBe(expected.publicKey);
      expect(vector.input).toBe(expected.input);
      expect(vector.output).toBe(VALID);
      expect(expected.verifies(fromHex(vector.input))).toBe(true);
    },
  );

  it.each(vectors.map((vector) => [vector.name, vector] as const))(
    "%s fails with a changed byte",
    (_name, vector) => {
      const { verifies } = expectedFromSdk(vector);
      const length = fromHex(vector.input).length;

      expect(verifies(withFlippedByte(vector.input, 0))).toBe(false);
      expect(verifies(withFlippedByte(vector.input, length - 1))).toBe(false);
    },
  );
});

describe("parsePrecompileSignatureVectors", () => {
  it("rejects text that is not JSON", () => {
    const result = parsePrecompileSignatureVectors("{");
    expect(result.isErr() && result.error).toMatchObject({ _tag: "VectorFileJsonError" });
  });

  it("rejects a file of another suite", () => {
    const json = JSON.stringify({
      format: "ghostbags-test-vectors",
      version: 1,
      suite: "result-digests",
      description: "Result digests",
      vectors: [],
    });
    const result = parsePrecompileSignatureVectors(json);
    expect(result.isErr() && result.error).toMatchObject({
      _tag: "VectorFileShapeError",
      path: "suite",
    });
  });

  it("names the vector that has a bad field", () => {
    const file: unknown = JSON.parse(readFileSync(VECTOR_FILE, "utf8"));
    const json = JSON.stringify(file, (key, value: unknown) =>
      key === "signature" ? "0xzz" : value,
    );
    const result = parsePrecompileSignatureVectors(json);
    expect(result.isErr() && result.error).toMatchObject({
      _tag: "VectorFileShapeError",
      path: "vectors[0]",
    });
  });

  it("names the second vector that has the same name", () => {
    const vectors = readVectors();
    const json = formatVectorFile({
      ...precompileSignatureVectorFile([]),
      vectors: [...vectors, vectors[0]],
    });
    const result = parsePrecompileSignatureVectors(json);
    expect(result.isErr() && result.error).toMatchObject({
      _tag: "VectorFileShapeError",
      path: "vectors[2].name",
    });
  });

  it("rejects a file that is not an object", () => {
    const result = parsePrecompileSignatureVectors("[]");
    expect(result.isErr() && result.error).toMatchObject({
      _tag: "VectorFileShapeError",
      path: "$",
    });
  });
});
