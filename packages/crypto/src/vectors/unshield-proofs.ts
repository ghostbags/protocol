import { noteCommitment, owner, sealTagged, selfChannel, spendingKey } from "@orbinum/crypto";
import { panic, Result } from "better-result";
import { bytesToHex } from "viem";
import type { Address } from "viem";
import { encodeUnshieldData, unshieldData } from "../proof/transact-data.ts";
import { PROVER_ENTROPY_BYTES } from "../proof/transfer.ts";
import {
  isUnshieldStatement,
  proveUnshieldWitness,
  unshieldMemoHash,
  unshieldWitness,
} from "../proof/unshield.ts";
import type { UnshieldStatement, UnshieldWitness } from "../proof/unshield.ts";
import { noteTree, noteTreePath } from "../tree/note-tree.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";

export const UNSHIELD_PROOFS_SUITE = "unshield-proofs";

export type UnshieldProofVector = {
  readonly name: string;
  readonly chainId: string;
  readonly pool: Hex;
  readonly token: Hex;
  readonly appId: string;
  readonly maxAppFeeBps: number;
  readonly changeMemo: Hex;
  readonly memoHash: Hex;
  readonly witness: UnshieldWitness;
  readonly entropy: Hex;
  readonly statement: UnshieldStatement;
  readonly publicData: Hex;
  readonly proofLength: number;
  readonly proofHash: Hex;
};

export type UnshieldProofCase = {
  readonly name: string;
  readonly chainId: bigint;
  readonly pool: Address;
  readonly token: Address;
  readonly recipient: Address;
  readonly appId: bigint;
  readonly maxAppFeeBps: number;
  readonly noteValue: bigint;
  readonly amount: bigint;
  readonly fee: bigint;
  readonly entropyByte: number;
};

const BAG_SEED = new Uint8Array(32).fill(0x03);
const ASSET = 1;

const isSizedHex = (value: unknown, bytes: number): value is Hex =>
  isHex(value) && value.length === 2 + bytes * 2;

const isWitness = (value: unknown): value is UnshieldWitness =>
  typeof value === "object" &&
  value !== null &&
  "sk" in value &&
  typeof value.sk === "string" &&
  "noteValue" in value &&
  typeof value.noteValue === "string" &&
  "path" in value &&
  Array.isArray(value.path) &&
  "recipient" in value &&
  typeof value.recipient === "string" &&
  "memoHash" in value &&
  typeof value.memoHash === "string";

export const isUnshieldProofVector = (item: unknown): item is UnshieldProofVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "chainId" in item &&
  typeof item.chainId === "string" &&
  "pool" in item &&
  isSizedHex(item.pool, 20) &&
  "token" in item &&
  isSizedHex(item.token, 20) &&
  "appId" in item &&
  typeof item.appId === "string" &&
  "maxAppFeeBps" in item &&
  typeof item.maxAppFeeBps === "number" &&
  "changeMemo" in item &&
  isHex(item.changeMemo) &&
  "memoHash" in item &&
  isSizedHex(item.memoHash, 32) &&
  "witness" in item &&
  isWitness(item.witness) &&
  "entropy" in item &&
  isSizedHex(item.entropy, PROVER_ENTROPY_BYTES) &&
  "statement" in item &&
  isUnshieldStatement(item.statement) &&
  "publicData" in item &&
  isHex(item.publicData) &&
  "proofLength" in item &&
  typeof item.proofLength === "number" &&
  "proofHash" in item &&
  isSizedHex(item.proofHash, 32);

const blindingOf = (byte: number): string => byte.toString(16).padStart(2, "0").repeat(48);

const counterRandom = (seed: number) => (length: number) =>
  Uint8Array.from({ length }, (_, at) => (seed * 37 + at * 11 + length) % 256);

const changeMemoOf = (value: bigint, blinding: string): Uint8Array =>
  value === 0n
    ? new Uint8Array()
    : sealTagged(
        selfChannel(BAG_SEED, 0),
        2,
        JSON.stringify({ value: value.toString(), asset: ASSET, blinding }),
      );

export const unshieldProofVector = (testCase: UnshieldProofCase): UnshieldProofVector => {
  const sk = spendingKey(BAG_SEED, 0);
  const bagOwner = owner(sk);
  const noteBlinding = blindingOf(0x15);
  const changeBlinding = blindingOf(0x25);
  const changeValue = testCase.noteValue - testCase.amount - testCase.fee;
  const changeMemo = changeMemoOf(changeValue, changeBlinding);
  const leaf = noteCommitment(testCase.noteValue.toString(), ASSET, bagOwner, noteBlinding);
  const entropy = new Uint8Array(PROVER_ENTROPY_BYTES).fill(testCase.entropyByte);
  const binding = {
    chainId: testCase.chainId,
    pool: testCase.pool,
    appId: testCase.appId,
    maxAppFeeBps: testCase.maxAppFeeBps,
    token: testCase.token,
    changeMemo,
  };
  return Result.gen(function* () {
    const tree = yield* noteTree([leaf]);
    const path = yield* noteTreePath(tree, 0);
    const witness = yield* unshieldWitness({
      ...binding,
      spendingKey: sk,
      note: { value: testCase.noteValue, blinding: noteBlinding, path },
      asset: ASSET,
      amount: testCase.amount,
      fee: testCase.fee,
      recipient: testCase.recipient,
      change: changeValue === 0n ? undefined : { owner: bagOwner, blinding: changeBlinding },
      randomBytes: counterRandom(testCase.entropyByte),
    });
    const memoHash = yield* unshieldMemoHash(binding);
    const proved = yield* proveUnshieldWitness(witness, entropy);
    const data = yield* unshieldData({
      statement: proved.statement,
      token: testCase.token,
      appId: testCase.appId,
      maxAppFeeBps: testCase.maxAppFeeBps,
      changeMemo: bytesToHex(changeMemo),
    });
    const publicData = yield* encodeUnshieldData(data);
    return Result.ok({
      name: testCase.name,
      chainId: testCase.chainId.toString(),
      pool: testCase.pool,
      token: testCase.token,
      appId: testCase.appId.toString(),
      maxAppFeeBps: testCase.maxAppFeeBps,
      changeMemo: bytesToHex(changeMemo),
      memoHash,
      witness,
      entropy: bytesToHex(entropy),
      statement: proved.statement,
      publicData,
      proofLength: proved.proof.length,
      proofHash: proved.proofHash,
    });
  }).match({
    ok: (vector) => vector,
    err: (error) =>
      panic(`The "${testCase.name}" unshield proof case is invalid: ${error.message}`),
  });
};

const POOL_A = "0x5eed00000000000000000000000000000000a001";
const POOL_B = "0x5eed00000000000000000000000000000000b002";
const TOKEN = "0x5eed00000000000000000000000000000000c0de";
const RECIPIENT = "0x00000000000000000000000000000000000f4E5d";

const PARTIAL_UNSHIELD = {
  chainId: 1952n,
  token: TOKEN,
  recipient: RECIPIENT,
  appId: 1n,
  maxAppFeeBps: 30,
  noteValue: 1_000_000n,
  amount: 600_000n,
  fee: 2000n,
  entropyByte: 0x51,
} as const;

export const UNSHIELD_PROOF_CASES: ReadonlyArray<UnshieldProofCase> = [
  {
    name: "part of a note to a recipient, with change, for App 1",
    pool: POOL_A,
    ...PARTIAL_UNSHIELD,
  },
  {
    name: "the same unshield for another pool",
    pool: POOL_B,
    ...PARTIAL_UNSHIELD,
  },
  {
    name: "a whole note to a recipient with no App and no change",
    chainId: 1952n,
    pool: POOL_A,
    token: TOKEN,
    recipient: RECIPIENT,
    appId: 0n,
    maxAppFeeBps: 0,
    noteValue: 500_000n,
    amount: 498_000n,
    fee: 2000n,
    entropyByte: 0x52,
  },
];

export const unshieldProofVectorFile = (
  cases: ReadonlyArray<UnshieldProofCase>,
): VectorFile<UnshieldProofVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: UNSHIELD_PROOFS_SUITE,
  description:
    'Unshield proofs (@orbinum/crypto 0.3.1, orbinum/unshield/v1). The prover is deterministic: proveUnshield(JSON of witness, entropy) gives the proof whose keccak256 is proofHash. The proofs are not in the file; make them with `vp run @ghostbags/crypto#sample-proofs`. recipient is the EVM address left-padded to 32 bytes. memoHash = keccak256("GhostBags.v1.unshield" || domain || uint256 appId || uint16 maxAppFeeBps || address token || keccak256(changeMemo)), packed, where domain is the proof chain domain of chainId and pool. changeMemo is empty when the whole note leaves. publicData is the transact public data abi.encode(uint8 1, UnshieldData).',
  vectors: cases.map(unshieldProofVector),
});

export const parseUnshieldProofVectors = (
  json: string,
): Result<ReadonlyArray<UnshieldProofVector>, VectorFileError> =>
  parseVectorFile(json, UNSHIELD_PROOFS_SUITE, isUnshieldProofVector).map((file) => file.vectors);
