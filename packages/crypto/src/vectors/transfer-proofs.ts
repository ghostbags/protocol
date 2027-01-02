import { noteCommitment, owner, sealTagged, selfChannel, spendingKey } from "@orbinum/crypto";
import { panic, Result } from "better-result";
import { bytesToHex } from "viem";
import type { Address } from "viem";
import {
  isTransferStatement,
  PROVER_ENTROPY_BYTES,
  privateSendMemoHash,
  proveTransfer,
  transferWitness,
} from "../proof/transfer.ts";
import type {
  NewNote,
  PrivateSendMemos,
  TransferStatement,
  TransferWitness,
} from "../proof/transfer.ts";
import { noteTree, noteTreePath } from "../tree/note-tree.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";

export const TRANSFER_PROOFS_SUITE = "transfer-proofs";

export type TransferProofVector = {
  readonly name: string;
  readonly chainId: string;
  readonly pool: Hex;
  readonly memos: readonly [Hex, Hex];
  readonly memoHash: Hex;
  readonly witness: TransferWitness;
  readonly entropy: Hex;
  readonly statement: TransferStatement;
  readonly proofLength: number;
  readonly proofHash: Hex;
};

export type TransferProofCase = {
  readonly name: string;
  readonly chainId: bigint;
  readonly pool: Address;
  readonly inputValues: ReadonlyArray<bigint>;
  readonly outputs: ReadonlyArray<"receiver" | "change">;
  readonly outputValues: ReadonlyArray<bigint>;
  readonly fee: bigint;
  readonly entropyByte: number;
};

const SENDER_SEED = new Uint8Array(32).fill(0x03);
const RECEIVER_SEED = new Uint8Array(32).fill(0x7f);
const ASSET = 1;

const isSizedHex = (value: unknown, bytes: number): value is Hex =>
  isHex(value) && value.length === 2 + bytes * 2;

const isWitness = (value: unknown): value is TransferWitness =>
  typeof value === "object" &&
  value !== null &&
  "inputs" in value &&
  Array.isArray(value.inputs) &&
  value.inputs.length === 2 &&
  "outputs" in value &&
  Array.isArray(value.outputs) &&
  value.outputs.length === 2 &&
  "asset" in value &&
  typeof value.asset === "number" &&
  "fee" in value &&
  typeof value.fee === "string" &&
  "memoHash" in value &&
  typeof value.memoHash === "string";

export const isTransferProofVector = (item: unknown): item is TransferProofVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "chainId" in item &&
  typeof item.chainId === "string" &&
  "pool" in item &&
  isSizedHex(item.pool, 20) &&
  "memos" in item &&
  Array.isArray(item.memos) &&
  item.memos.length === 2 &&
  item.memos.every(isHex) &&
  "memoHash" in item &&
  isSizedHex(item.memoHash, 32) &&
  "witness" in item &&
  isWitness(item.witness) &&
  "entropy" in item &&
  isSizedHex(item.entropy, PROVER_ENTROPY_BYTES) &&
  "statement" in item &&
  isTransferStatement(item.statement) &&
  "proofLength" in item &&
  typeof item.proofLength === "number" &&
  "proofHash" in item &&
  isSizedHex(item.proofHash, 32);

const blindingOf = (byte: number): string => byte.toString(16).padStart(2, "0").repeat(48);

const counterRandom = (seed: number) => (length: number) =>
  Uint8Array.from({ length }, (_, at) => (seed * 37 + at * 11 + length) % 256);

type Parties = { readonly sk: string; readonly sender: string; readonly receiver: string };

const parties = (): Parties => {
  const sk = spendingKey(SENDER_SEED, 0);
  return { sk, sender: owner(sk), receiver: owner(spendingKey(RECEIVER_SEED, 0)) };
};

const outputNote = (
  who: Parties,
  kind: "receiver" | "change",
  value: bigint,
  at: number,
): NewNote => ({
  value,
  owner: kind === "receiver" ? who.receiver : who.sender,
  blinding: blindingOf(0x20 + at),
});

const memoFor = (note: NewNote, kind: "receiver" | "change"): Uint8Array =>
  sealTagged(
    selfChannel(kind === "receiver" ? RECEIVER_SEED : SENDER_SEED, 0),
    1,
    JSON.stringify({ value: note.value.toString(), asset: ASSET, blinding: note.blinding }),
  );

const memosOf = (
  notes: ReadonlyArray<NewNote>,
  kinds: ReadonlyArray<"receiver" | "change">,
): PrivateSendMemos => {
  const sealed = notes.map((note, at) => memoFor(note, kinds[at] ?? "change"));
  return [sealed[0] ?? new Uint8Array(), sealed[1] ?? sealed[0] ?? new Uint8Array()];
};

export const transferProofVector = (testCase: TransferProofCase): TransferProofVector => {
  const who = parties();
  const blindings = testCase.inputValues.map((_, at) => blindingOf(0x10 + at));
  const leaves = testCase.inputValues.map((value, at) =>
    noteCommitment(value.toString(), ASSET, who.sender, blindings[at] ?? ""),
  );
  const outputs = testCase.outputs.map((kind, at) =>
    outputNote(who, kind, testCase.outputValues[at] ?? 0n, at),
  );
  const memos = memosOf(outputs, testCase.outputs);
  const entropy = new Uint8Array(PROVER_ENTROPY_BYTES).fill(testCase.entropyByte);
  return Result.gen(function* () {
    const tree = yield* noteTree(leaves);
    const inputs = yield* Result.all(
      testCase.inputValues.map((value, at) =>
        noteTreePath(tree, at).map((path) => ({ value, blinding: blindings[at] ?? "", path })),
      ),
    );
    const witness = yield* transferWitness({
      chainId: testCase.chainId,
      pool: testCase.pool,
      spendingKey: who.sk,
      inputs,
      outputs,
      asset: ASSET,
      fee: testCase.fee,
      memos,
      randomBytes: counterRandom(testCase.entropyByte),
    });
    const memoHash = yield* privateSendMemoHash({
      chainId: testCase.chainId,
      pool: testCase.pool,
      memos,
    });
    const proved = yield* proveTransfer(witness, entropy);
    return Result.ok({
      name: testCase.name,
      chainId: testCase.chainId.toString(),
      pool: testCase.pool,
      memos: [bytesToHex(memos[0]), bytesToHex(memos[1])] as const,
      memoHash,
      witness,
      entropy: bytesToHex(entropy),
      statement: proved.statement,
      proofLength: proved.proof.length,
      proofHash: proved.proofHash,
    });
  }).match({
    ok: (vector) => vector,
    err: (error) =>
      panic(`The "${testCase.name}" transfer proof case is invalid: ${error.message}`),
  });
};

const POOL_A = "0x5eed00000000000000000000000000000000a001";
const POOL_B = "0x5eed00000000000000000000000000000000b002";

const ONE_NOTE_SEND = {
  chainId: 1952n,
  inputValues: [1_000_000n],
  outputs: ["receiver", "change"],
  outputValues: [700_000n, 298_000n],
  fee: 2000n,
  entropyByte: 0x41,
} as const;

export const TRANSFER_PROOF_CASES: ReadonlyArray<TransferProofCase> = [
  {
    name: "one note to a receiver with change, padded with a dummy input",
    pool: POOL_A,
    ...ONE_NOTE_SEND,
  },
  {
    name: "the same private send for another pool",
    pool: POOL_B,
    ...ONE_NOTE_SEND,
  },
  {
    name: "two notes to one receiver, padded with a dummy output",
    chainId: 1952n,
    pool: POOL_A,
    inputValues: [600_000n, 500_000n],
    outputs: ["receiver"],
    outputValues: [1_098_000n],
    fee: 2000n,
    entropyByte: 0x42,
  },
];

export const transferProofVectorFile = (
  cases: ReadonlyArray<TransferProofCase>,
): VectorFile<TransferProofVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: TRANSFER_PROOFS_SUITE,
  description:
    "Private send proofs (@orbinum/crypto 0.3.1, orbinum/transfer/v1-n2). The prover is deterministic: proveTransfer(JSON of witness, entropy) gives the proof whose keccak256 is proofHash. The proofs (about 180 KB each) are not in the file; make them with `vp run @ghostbags/crypto#sample-proofs`. memoHash = keccak256(domain || keccak256(memos[0]) || keccak256(memos[1])), where domain is the proof chain domain of chainId and pool.",
  vectors: cases.map(transferProofVector),
});

export const parseTransferProofVectors = (
  json: string,
): Result<ReadonlyArray<TransferProofVector>, VectorFileError> =>
  parseVectorFile(json, TRANSFER_PROOFS_SUITE, isTransferProofVector).map((file) => file.vectors);
