import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { commitmentFromHidden, hiddenOwner, initSync } from "@orbinum/crypto";
import { concatHex, encodeAbiParameters, encodePacked, keccak256 } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  COMMIT_SHIELDS_CASES,
  commitShieldsVectorFile,
  formatVectorFile,
  parseCommitShieldsVectors,
  parseEmptySubtreeVectors,
  parseShieldNoteVectors,
} from "../src/index.ts";
import type { CommitShieldsVector } from "../src/index.ts";

const VECTORS_DIR = new URL("../../../vectors/", import.meta.url);
const VECTOR_FILE = new URL("commit-shields.json", VECTORS_DIR);

const readVectors = (): ReadonlyArray<CommitShieldsVector> =>
  parseCommitShieldsVectors(readFileSync(VECTOR_FILE, "utf8")).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

const emptySubtrees = (): ReadonlyArray<string> =>
  parseEmptySubtreeVectors(readFileSync(new URL("empty-subtrees.json", VECTORS_DIR), "utf8")).match(
    {
      ok: (vectors) => vectors.map((vector) => vector.root.slice(2)),
      err: (error) => expect.fail(error.message),
    },
  );

const bare = (hex: string): string => hex.slice(2);

const rootOfLeaves = (leaves: ReadonlyArray<string>): string => {
  const empty = emptySubtrees();
  const top = Array.from({ length: 20 }).reduce<ReadonlyArray<string>>(
    (level, _, height) =>
      Array.from({ length: Math.ceil(level.length / 2) }, (_unused, at) =>
        hiddenOwner(level[2 * at] ?? "", level[2 * at + 1] ?? empty[height] ?? ""),
      ),
    leaves,
  );
  return top[0] ?? empty[20] ?? "";
};

const independentDigest = (vector: CommitShieldsVector): string =>
  keccak256(
    concatHex([
      encodePacked(
        ["string", "uint256", "address", "uint8", "bytes32", "bytes32"],
        [
          "GhostBags.v1",
          BigInt(vector.chainId),
          vector.pool,
          1,
          vector.proofHash,
          keccak256(vector.publicData),
        ],
      ),
      vector.oldRoot,
      vector.newRoot,
      encodePacked(["uint256"], [BigInt(vector.nonce)]),
    ]),
  );

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

describe("commit-shields vectors", () => {
  it("is the output of the vector generator", () => {
    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(
      formatVectorFile(commitShieldsVectorFile(COMMIT_SHIELDS_CASES)),
    );
  });

  it("uses the public data of the shield-notes vectors for each shield", () => {
    const notes = parseShieldNoteVectors(
      readFileSync(new URL("shield-notes.json", VECTORS_DIR), "utf8"),
    ).unwrap();
    const shields = readVectors().flatMap((vector) => vector.shields);

    expect(shields.map((shield) => shield.shieldId)).toEqual(["1", "2", "3"]);
    shields.forEach((shield) => {
      const note = notes.find((candidate) => candidate.hiddenOwner === shield.hiddenOwner);
      expect(note).toMatchObject({
        asset: shield.asset,
        value: shield.netAmount,
        memo: shield.memo,
      });
    });
  });

  it("recomputes every commitment and root from the public shield data alone", () => {
    const leaves: Array<string> = [];
    readVectors().forEach((vector) => {
      expect(vector.firstLeafIndex).toBe(leaves.length);
      expect(bare(vector.oldRoot)).toBe(rootOfLeaves(leaves));
      const commitments = vector.shields.map((shield) =>
        commitmentFromHidden(shield.netAmount, shield.asset, bare(shield.hiddenOwner)),
      );
      expect(vector.commitments.map(bare)).toEqual(commitments);
      leaves.push(...commitments);
      expect(bare(vector.newRoot)).toBe(rootOfLeaves(leaves));
    });
  });

  it("binds the shield ids, the public data and the digest", () => {
    readVectors().forEach((vector, nonce) => {
      const shieldIds = vector.shields.map((shield) => BigInt(shield.shieldId));
      expect(vector.nonce).toBe(nonce.toString());
      expect(vector.proofHash).toBe(keccak256(encodePacked(["uint256[]"], [shieldIds])));
      expect(vector.publicData).toBe(
        encodeAbiParameters(
          [{ type: "uint256[]" }, { type: "bytes[]" }, { type: "bytes[]" }],
          [shieldIds, vector.commitments, vector.shields.map((shield) => shield.memo)],
        ),
      );
      expect(vector.digest).toBe(independentDigest(vector));
    });
  });
});
