import { panic, Result } from "better-result";
import { bytesToHex } from "viem";
import { openBag } from "../bag/open-bag.ts";
import { sealShieldNote } from "../shield/shield-note.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";

export const SHIELD_NOTES_SUITE = "shield-notes";

export type ShieldNoteVector = {
  readonly name: string;
  readonly bagSeed: Hex;
  readonly owner: string;
  readonly selfChannel: string;
  readonly asset: number;
  readonly value: string;
  readonly messageNumber: number;
  readonly blinding: string;
  readonly hiddenOwner: Hex;
  readonly memo: Hex;
  readonly memoTag: Hex;
  readonly commitment: string;
};

export type ShieldNoteCase = {
  readonly name: string;
  readonly bagSeed: Uint8Array;
  readonly asset: number;
  readonly value: bigint;
  readonly messageNumber: number;
  readonly blinding: string;
};

const isLowerHex = (value: unknown, hexLength: number): value is string =>
  typeof value === "string" && new RegExp(`^[0-9a-f]{${hexLength}}$`).test(value);

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1;

export const isShieldNoteVector = (item: unknown): item is ShieldNoteVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "bagSeed" in item &&
  isHex(item.bagSeed) &&
  "owner" in item &&
  isLowerHex(item.owner, 96) &&
  "selfChannel" in item &&
  isLowerHex(item.selfChannel, 64) &&
  "asset" in item &&
  isCount(item.asset) &&
  "value" in item &&
  typeof item.value === "string" &&
  /^[1-9][0-9]*$/.test(item.value) &&
  "messageNumber" in item &&
  isCount(item.messageNumber) &&
  "blinding" in item &&
  isLowerHex(item.blinding, 96) &&
  "hiddenOwner" in item &&
  isHex(item.hiddenOwner) &&
  "memo" in item &&
  isHex(item.memo) &&
  "memoTag" in item &&
  isHex(item.memoTag) &&
  "commitment" in item &&
  isLowerHex(item.commitment, 96);

export const shieldNoteVector = (testCase: ShieldNoteCase): ShieldNoteVector =>
  Result.gen(function* () {
    const bag = yield* openBag(testCase.bagSeed);
    const shielded = yield* sealShieldNote({ bag, ...testCase });
    return Result.ok({
      name: testCase.name,
      bagSeed: bytesToHex(testCase.bagSeed),
      owner: bag.owner,
      selfChannel: bag.selfChannel,
      asset: testCase.asset,
      value: testCase.value.toString(),
      messageNumber: testCase.messageNumber,
      blinding: testCase.blinding,
      hiddenOwner: shielded.hiddenOwner,
      memo: shielded.memo,
      memoTag: shielded.memoTag,
      commitment: shielded.commitment,
    });
  }).match({
    ok: (vector) => vector,
    err: (error) => panic(`The "${testCase.name}" test vector case is invalid: ${error.message}`),
  });

export const SHIELD_NOTE_CASES: ReadonlyArray<ShieldNoteCase> = [
  {
    name: "bag seed 0x03 shields 0.1 of asset 1 at 0.10% Protocol fee and 0.30% App fee, message 1",
    bagSeed: new Uint8Array(32).fill(0x03),
    asset: 1,
    value: 99_600n,
    messageNumber: 1,
    blinding: "01000000".repeat(12),
  },
  {
    name: "bag seed 0x7f shields 100 of asset 2 at 0.10% Protocol fee and no App fee, message 2",
    bagSeed: new Uint8Array(32).fill(0x7f),
    asset: 2,
    value: 99_900_000n,
    messageNumber: 2,
    blinding: "00000000ffffff7e".repeat(6),
  },
];

export const shieldNoteVectorFile = (
  cases: ReadonlyArray<ShieldNoteCase>,
): VectorFile<ShieldNoteVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: SHIELD_NOTES_SUITE,
  description:
    "Shield notes from @orbinum/crypto 0.3.1. `value` is the net amount after the Protocol fee and the App fee, in base units. `hiddenOwner` is hiddenOwner(owner, blinding), the 48 bytes that GhostPool.shield takes. `memo` is the 101-byte tagged memo (format byte 0x11, then the 16-byte `memoTag`) sealed in the self channel with message number `messageNumber`; it opens to { value, asset, blinding }. `commitment` is commitmentFromHidden(value, asset, hiddenOwner), the Note commitment.",
  vectors: cases.map(shieldNoteVector),
});

export const parseShieldNoteVectors = (
  json: string,
): Result<ReadonlyArray<ShieldNoteVector>, VectorFileError> =>
  parseVectorFile(json, SHIELD_NOTES_SUITE, isShieldNoteVector).map((file) => file.vectors);
