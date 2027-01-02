import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initSync, proveUnshield, verifyUnshield } from "@orbinum/crypto";
import { Result } from "better-result";
import { encodePacked, hexToBytes, keccak256 } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  formatVectorFile,
  parseUnshieldProofVectors,
  UNSHIELD_PROOF_CASES,
  unshieldProofVectorFile,
} from "../src/index.ts";
import type { UnshieldProofVector } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/unshield-proofs.json", import.meta.url);

const readVectors = (): ReadonlyArray<UnshieldProofVector> =>
  parseUnshieldProofVectors(readFileSync(VECTOR_FILE, "utf8")).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

const viemMemoHash = (vector: UnshieldProofVector) =>
  keccak256(
    encodePacked(
      ["string", "bytes32", "uint256", "uint16", "address", "bytes32"],
      [
        "GhostBags.v1.unshield",
        keccak256(
          encodePacked(
            ["string", "uint256", "address"],
            ["GhostBags.v1", BigInt(vector.chainId), vector.pool],
          ),
        ),
        BigInt(vector.appId),
        vector.maxAppFeeBps,
        vector.token,
        keccak256(vector.changeMemo),
      ],
    ),
  );

const prove = (vector: UnshieldProofVector) => {
  const proved = proveUnshield(JSON.stringify(vector.witness), hexToBytes(vector.entropy));
  return { proof: proved.proof, statement: proved.statement };
};

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

describe("unshield proof vectors", () => {
  const vectors = readVectors();
  const named = vectors.map((vector) => [vector.name, vector] as const);

  it("is the output of the vector generator", () => {
    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(
      formatVectorFile(unshieldProofVectorFile(UNSHIELD_PROOF_CASES)),
    );
  });

  it.each(named)(
    "%s: the library proves the witness to the proof hash and statement",
    (_name, vector) => {
      const { proof, statement } = prove(vector);

      expect(keccak256(proof)).toBe(vector.proofHash);
      expect(proof).toHaveLength(vector.proofLength);
      expect(JSON.parse(statement)).toEqual(vector.statement);
      expect(Result.try(() => verifyUnshield(statement, proof)).isOk()).toBe(true);
    },
  );

  it.each(named)(
    "%s: the memo hash binds the chain, the pool, the app, the max app fee, the token and the change memo",
    (_name, vector) => {
      expect(vector.memoHash).toBe(viemMemoHash(vector));
      expect(vector.statement.memoHash).toBe(vector.memoHash.slice(2));
      expect(vector.witness.memoHash).toBe(vector.memoHash.slice(2));
    },
  );

  it("has a change note and a change memo only when part of the note leaves", () => {
    const [partial, , whole] = vectors;

    expect(partial?.statement.changeCommitment).not.toBeNull();
    expect(partial?.changeMemo).toHaveLength(2 + 101 * 2);
    expect(whole?.statement.changeCommitment).toBeNull();
    expect(whole?.changeMemo).toBe("0x");
  });

  it("has a proof for one pool that does not verify with the statement for another pool", () => {
    const [poolA, poolB] = vectors;
    const { proof } = prove(poolA ?? expect.fail("no first vector"));
    const forPoolB = JSON.stringify({ ...poolA?.statement, memoHash: poolB?.statement.memoHash });

    expect(poolA?.pool).not.toBe(poolB?.pool);
    expect(Result.try(() => verifyUnshield(forPoolB, proof)).isOk()).toBe(false);
  });
});
