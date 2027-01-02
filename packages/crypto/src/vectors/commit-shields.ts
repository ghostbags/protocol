import type { Result } from "better-result";
import { panic } from "better-result";
import { resultDigest } from "../digest/result-digest.ts";
import { commitShieldsResult } from "../shield/commit-shields.ts";
import type { CommittableShield } from "../shield/commit-shields.ts";
import { EMPTY_NOTE_TREE } from "../tree/note-tree.ts";
import type { NoteTree } from "../tree/note-tree.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";
import { SHIELD_NOTE_CASES, shieldNoteVector } from "./shield-notes.ts";

export const COMMIT_SHIELDS_SUITE = "commit-shields";

export type CommitShieldsVectorShield = {
  readonly shieldId: string;
  readonly asset: number;
  readonly netAmount: string;
  readonly hiddenOwner: Hex;
  readonly memo: Hex;
};

export type CommitShieldsVector = {
  readonly name: string;
  readonly chainId: string;
  readonly pool: Hex;
  readonly nonce: string;
  readonly firstLeafIndex: number;
  readonly shields: ReadonlyArray<CommitShieldsVectorShield>;
  readonly commitments: ReadonlyArray<Hex>;
  readonly proofHash: Hex;
  readonly publicData: Hex;
  readonly oldRoot: Hex;
  readonly newRoot: Hex;
  readonly digest: Hex;
};

export type CommitShieldsCaseShield = {
  readonly shieldId: bigint;
  readonly note: number;
};

export type CommitShieldsCase = {
  readonly name: string;
  readonly batches: ReadonlyArray<ReadonlyArray<CommitShieldsCaseShield>>;
};

const LOCAL_CHAIN_ID = 31_337n;
const LOCAL_POOL = "0x5eed0000000000000000000000000000000000b1";

const isDecimal = (value: unknown): value is string =>
  typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value);

const isHexList = (value: unknown): value is ReadonlyArray<Hex> =>
  Array.isArray(value) && value.every(isHex);

const isVectorShield = (item: unknown): item is CommitShieldsVectorShield =>
  typeof item === "object" &&
  item !== null &&
  "shieldId" in item &&
  isDecimal(item.shieldId) &&
  "asset" in item &&
  typeof item.asset === "number" &&
  Number.isInteger(item.asset) &&
  "netAmount" in item &&
  isDecimal(item.netAmount) &&
  "hiddenOwner" in item &&
  isHex(item.hiddenOwner) &&
  "memo" in item &&
  isHex(item.memo);

const isVectorShieldList = (value: unknown): value is ReadonlyArray<CommitShieldsVectorShield> =>
  Array.isArray(value) && value.every(isVectorShield);

export const isCommitShieldsVector = (item: unknown): item is CommitShieldsVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "chainId" in item &&
  isDecimal(item.chainId) &&
  "pool" in item &&
  isHex(item.pool) &&
  "nonce" in item &&
  isDecimal(item.nonce) &&
  "firstLeafIndex" in item &&
  typeof item.firstLeafIndex === "number" &&
  Number.isInteger(item.firstLeafIndex) &&
  "shields" in item &&
  isVectorShieldList(item.shields) &&
  "commitments" in item &&
  isHexList(item.commitments) &&
  "proofHash" in item &&
  isHex(item.proofHash) &&
  "publicData" in item &&
  isHex(item.publicData) &&
  "oldRoot" in item &&
  isHex(item.oldRoot) &&
  "newRoot" in item &&
  isHex(item.newRoot) &&
  "digest" in item &&
  isHex(item.digest);

const committableOf = (name: string, shield: CommitShieldsCaseShield): CommittableShield => {
  const noteCase =
    SHIELD_NOTE_CASES[shield.note] ??
    panic(`The "${name}" case names a shield note that is not there.`);
  const note = shieldNoteVector(noteCase);
  return {
    shieldId: shield.shieldId,
    asset: note.asset,
    netAmount: BigInt(note.value),
    hiddenOwner: note.hiddenOwner,
    memo: note.memo,
  };
};

const vectorShield = (shield: CommittableShield): CommitShieldsVectorShield => ({
  shieldId: shield.shieldId.toString(),
  asset: shield.asset,
  netAmount: shield.netAmount.toString(),
  hiddenOwner: shield.hiddenOwner,
  memo: shield.memo,
});

type Step = {
  readonly tree: NoteTree;
  readonly vectors: ReadonlyArray<CommitShieldsVector>;
};

const commitBatch =
  (testCase: CommitShieldsCase) =>
  (step: Step, batch: ReadonlyArray<CommitShieldsCaseShield>, nonce: number): Step => {
    const shields = batch.map((shield) => committableOf(testCase.name, shield));
    const fail = (error: Readonly<{ message: string }>): never =>
      panic(`The "${testCase.name}" commit-shields case is bad. ${error.message}`);
    const committed = commitShieldsResult({
      chainId: LOCAL_CHAIN_ID,
      pool: LOCAL_POOL,
      nonce: BigInt(nonce),
      tree: step.tree,
      shields,
    }).match({ ok: (value) => value, err: fail });
    const digest = resultDigest(committed.fields).match({ ok: (value) => value, err: fail });
    const vector: CommitShieldsVector = {
      name: `${testCase.name}, result ${nonce + 1} of ${testCase.batches.length}`,
      chainId: LOCAL_CHAIN_ID.toString(),
      pool: LOCAL_POOL,
      nonce: nonce.toString(),
      firstLeafIndex: step.tree.size,
      shields: shields.map(vectorShield),
      commitments: committed.commitments,
      proofHash: committed.fields.proofHash,
      publicData: committed.fields.publicData,
      oldRoot: committed.fields.oldRoot,
      newRoot: committed.fields.newRoot,
      digest,
    };
    return { tree: committed.tree, vectors: [...step.vectors, vector] };
  };

const caseVectors = (testCase: CommitShieldsCase): ReadonlyArray<CommitShieldsVector> =>
  testCase.batches.reduce(commitBatch(testCase), { tree: EMPTY_NOTE_TREE, vectors: [] }).vectors;

export const COMMIT_SHIELDS_CASES: ReadonlyArray<CommitShieldsCase> = [
  {
    name: "the Committee commits shields 1 and 2, then shield 3, from the empty tree on a local chain",
    batches: [
      [
        { shieldId: 1n, note: 0 },
        { shieldId: 2n, note: 1 },
      ],
      [{ shieldId: 3n, note: 0 }],
    ],
  },
];

export const commitShieldsVectorFile = (
  cases: ReadonlyArray<CommitShieldsCase>,
): VectorFile<CommitShieldsVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: COMMIT_SHIELDS_SUITE,
  description:
    "commitShields results of the Committee, in order. Each shield has the public data of its ShieldQueued event: `asset` and `netAmount` (quote.asset, quote.netAmount), `hiddenOwner` and `memo`. `commitments[i]` = commitmentFromHidden(netAmount, asset, hiddenOwner) of `shields[i]` (@orbinum/crypto 0.3.1). `oldRoot` and `newRoot` are the note tree roots before and after the leaves, from leaf `firstLeafIndex`. `proofHash` = keccak256(shield ids as packed uint256 words). `publicData` = abi.encode(uint256[] shieldIds, bytes[] commitments, bytes[] memos). `digest` is the signed result digest with kind 1 (commitShields).",
  vectors: cases.flatMap(caseVectors),
});

export const parseCommitShieldsVectors = (
  json: string,
): Result<ReadonlyArray<CommitShieldsVector>, VectorFileError> =>
  parseVectorFile(json, COMMIT_SHIELDS_SUITE, isCommitShieldsVector).map((file) => file.vectors);
