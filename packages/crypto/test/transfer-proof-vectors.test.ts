import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initSync, proveTransfer, verifyTransfer } from "@orbinum/crypto";
import { Result } from "better-result";
import { encodePacked, hexToBytes, keccak256 } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  formatVectorFile,
  parseTransferProofVectors,
  TRANSFER_PROOF_CASES,
  transferProofVectorFile,
} from "../src/index.ts";
import type { TransferProofVector } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/transfer-proofs.json", import.meta.url);

const readVectors = (): ReadonlyArray<TransferProofVector> =>
  parseTransferProofVectors(readFileSync(VECTOR_FILE, "utf8")).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

const viemMemoHash = (vector: TransferProofVector) =>
  keccak256(
    encodePacked(
      ["bytes32", "bytes32", "bytes32"],
      [
        keccak256(
          encodePacked(
            ["string", "uint256", "address"],
            ["GhostBags.v1", BigInt(vector.chainId), vector.pool],
          ),
        ),
        keccak256(vector.memos[0]),
        keccak256(vector.memos[1]),
      ],
    ),
  );

const prove = (vector: TransferProofVector) => {
  const proved = proveTransfer(JSON.stringify(vector.witness), hexToBytes(vector.entropy));
  return { proof: proved.proof, statement: proved.statement };
};

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

describe("transfer proof vectors", () => {
  const vectors = readVectors();
  const named = vectors.map((vector) => [vector.name, vector] as const);

  it("is the output of the vector generator", () => {
    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(
      formatVectorFile(transferProofVectorFile(TRANSFER_PROOF_CASES)),
    );
  });

  it.each(named)(
    "%s: the library proves the witness to the proof hash and statement",
    (_name, vector) => {
      const { proof, statement } = prove(vector);

      expect(keccak256(proof)).toBe(vector.proofHash);
      expect(proof).toHaveLength(vector.proofLength);
      expect(JSON.parse(statement)).toEqual(vector.statement);
      expect(Result.try(() => verifyTransfer(statement, proof)).isOk()).toBe(true);
    },
  );

  it.each(named)("%s: the memo hash binds the chain, the pool and the memos", (_name, vector) => {
    expect(vector.memoHash).toBe(viemMemoHash(vector));
    expect(vector.statement.memoHash).toBe(vector.memoHash.slice(2));
    expect(vector.witness.memoHash).toBe(vector.memoHash.slice(2));
  });

  it("has a proof for one pool that does not verify with the statement for another pool", () => {
    const [poolA, poolB] = vectors;
    const { proof } = prove(poolA ?? expect.fail("no first vector"));
    const forPoolB = JSON.stringify({ ...poolA?.statement, memoHash: poolB?.statement.memoHash });

    expect(poolA?.pool).not.toBe(poolB?.pool);
    expect(Result.try(() => verifyTransfer(forPoolB, proof)).isOk()).toBe(false);
  });
});
