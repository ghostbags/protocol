import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initSync, merkleRoot } from "@orbinum/crypto";
import { concatHex, keccak256, numberToHex } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  commitShieldsProofHash,
  commitShieldsResult,
  decodeCommitShieldsPublicData,
  EMPTY_NOTE_TREE,
  encodeCommitShieldsPublicData,
  parseEmptySubtreeVectors,
  parseShieldNoteVectors,
} from "../src/index.ts";
import type { CommittableShield, ShieldNoteVector } from "../src/index.ts";

const VECTORS_DIR = new URL("../../../vectors/", import.meta.url);
const CHAIN = { chainId: 31_337n, pool: "0x5eed0000000000000000000000000000000000b1" } as const;

const emptySubtrees = (): ReadonlyArray<string> =>
  parseEmptySubtreeVectors(readFileSync(new URL("empty-subtrees.json", VECTORS_DIR), "utf8")).match(
    {
      ok: (vectors) => vectors.map((vector) => vector.root.slice(2)),
      err: (error) => expect.fail(error.message),
    },
  );

const shieldNotes = (): ReadonlyArray<ShieldNoteVector> =>
  parseShieldNoteVectors(readFileSync(new URL("shield-notes.json", VECTORS_DIR), "utf8")).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

const committable = (shieldId: bigint, note: ShieldNoteVector): CommittableShield => ({
  shieldId,
  asset: note.asset,
  netAmount: BigInt(note.value),
  hiddenOwner: note.hiddenOwner,
  memo: note.memo,
});

const twoShields = (): ReadonlyArray<CommittableShield> => {
  const [first, second] = shieldNotes();
  return first === undefined || second === undefined
    ? expect.fail("The shield-notes vectors have fewer than 2 notes.")
    : [committable(1n, first), committable(2n, second)];
};

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

describe("commitShieldsResult", () => {
  it("commits each shield with the commitment of its net amount, asset and hidden owner", () => {
    const result = commitShieldsResult({
      ...CHAIN,
      nonce: 0n,
      tree: EMPTY_NOTE_TREE,
      shields: twoShields(),
    });

    expect(result.isOk()).toBe(true);
    expect(result.unwrap().commitments).toEqual(
      shieldNotes()
        .slice(0, 2)
        .map((note) => `0x${note.commitment}`),
    );
  });

  it("gives the new root that a Merkle path of each leaf folds to", () => {
    const empty = emptySubtrees();
    const [first, second] = shieldNotes();
    const result = commitShieldsResult({
      ...CHAIN,
      nonce: 0n,
      tree: EMPTY_NOTE_TREE,
      shields: twoShields(),
    }).unwrap();
    const upperSiblings = empty.slice(1, 20).map((sibling) => ({ sibling, right: false }));

    const fromLeaf0 = merkleRoot(
      first?.commitment ?? "",
      JSON.stringify([{ sibling: second?.commitment ?? "", right: false }, ...upperSiblings]),
    );
    const fromLeaf1 = merkleRoot(
      second?.commitment ?? "",
      JSON.stringify([{ sibling: first?.commitment ?? "", right: true }, ...upperSiblings]),
    );

    expect(result.fields.newRoot).toBe(`0x${fromLeaf0}`);
    expect(result.fields.newRoot).toBe(`0x${fromLeaf1}`);
    expect(result.tree.size).toBe(2);
  });

  it("binds the chain, the nonce, the old root, the shield ids and the public data", () => {
    const shields = twoShields();
    const result = commitShieldsResult({
      ...CHAIN,
      nonce: 7n,
      tree: EMPTY_NOTE_TREE,
      shields,
    }).unwrap();
    const e20 = emptySubtrees()[20];

    expect(result.fields).toMatchObject({
      chainId: CHAIN.chainId,
      pool: CHAIN.pool,
      kind: "commitShields",
      nonce: 7n,
      oldRoot: `0x${e20}`,
      proofHash: keccak256(
        concatHex([numberToHex(1n, { size: 32 }), numberToHex(2n, { size: 32 })]),
      ),
    });
    expect(decodeCommitShieldsPublicData(result.fields.publicData).unwrap()).toEqual({
      shieldIds: [1n, 2n],
      commitments: result.commitments,
      memos: shields.map((shield) => shield.memo),
    });
  });

  it("adds the leaves after the leaves of the tree", () => {
    const shields = twoShields();
    const first = commitShieldsResult({
      ...CHAIN,
      nonce: 0n,
      tree: EMPTY_NOTE_TREE,
      shields: shields.slice(0, 1),
    }).unwrap();
    const second = commitShieldsResult({
      ...CHAIN,
      nonce: 1n,
      tree: first.tree,
      shields: shields.slice(1),
    }).unwrap();
    const both = commitShieldsResult({
      ...CHAIN,
      nonce: 0n,
      tree: EMPTY_NOTE_TREE,
      shields,
    }).unwrap();

    expect(second.fields.oldRoot).toBe(first.fields.newRoot);
    expect(second.fields.newRoot).toBe(both.fields.newRoot);
  });

  it("refuses an empty batch", () => {
    const result = commitShieldsResult({ ...CHAIN, nonce: 0n, tree: EMPTY_NOTE_TREE, shields: [] });

    expect(result.isErr() && result.error._tag).toBe("InvalidCommittableShieldError");
  });

  it.each([
    ["shieldId", { shieldId: 0n }],
    ["asset", { asset: 0 }],
    ["netAmount", { netAmount: 0n }],
    ["hiddenOwner", { hiddenOwner: `0x${"ff".repeat(48)}` }],
    ["memo", { memo: "0x11" }],
  ] as const)("refuses a shield with a bad %s", (field, change) => {
    const [first] = twoShields();
    const result = commitShieldsResult({
      ...CHAIN,
      nonce: 0n,
      tree: EMPTY_NOTE_TREE,
      shields: first === undefined ? [] : [{ ...first, ...change }],
    });

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidCommittableShieldError",
      field,
    });
  });
});

describe("commit shields public data", () => {
  it("is the ABI encoding of the shield ids, the commitments and the memos", () => {
    const data = {
      shieldIds: [3n],
      commitments: [`0x${"01".repeat(48)}`],
      memos: ["0x11aa"],
    } as const;
    const encoded = encodeCommitShieldsPublicData(data);

    expect(encoded.slice(0, 2 + 64 * 3)).toBe(
      `0x${[0x60, 0xa0, 0x1_40].map((offset) => offset.toString(16).padStart(64, "0")).join("")}`,
    );
    expect(decodeCommitShieldsPublicData(encoded).unwrap()).toEqual(data);
  });

  it("refuses bytes that are not the encoding", () => {
    const decoded = decodeCommitShieldsPublicData("0x1234");

    expect(decoded.isErr() && decoded.error._tag).toBe("CommitShieldsPublicDataError");
  });

  it("hashes the shield ids as packed uint256 words for the proof hash", () => {
    expect(commitShieldsProofHash([1n, 2n])).toBe(
      keccak256(concatHex([numberToHex(1n, { size: 32 }), numberToHex(2n, { size: 32 })])),
    );
  });
});
