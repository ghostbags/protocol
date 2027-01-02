import { Result } from "better-result";
import { keccak256, stringToHex } from "viem";
import type { Hex } from "../vectors/file.ts";
import type { DigestFieldError, ProofChain } from "./result-digest.ts";
import { fieldError, hexBody, packUint256, proofChainDomain } from "./result-digest.ts";

export const SCREENING_TAG = "GhostBags.v1.screen";

export const SCREENING_DECISIONS = ["approve", "reject"] as const;

export type ScreeningDecision = (typeof SCREENING_DECISIONS)[number];

export type ScreeningBatch = ProofChain & {
  readonly decision: ScreeningDecision;
  readonly shieldIds: ReadonlyArray<bigint>;
};

const decisionByte = (decision: ScreeningDecision): Result<string, DigestFieldError> => {
  switch (decision) {
    case "approve":
      return Result.ok("01");
    case "reject":
      return Result.ok("02");
    default: {
      const unknown: never = decision;
      return Result.err(fieldError("decision", `"approve" or "reject", not "${String(unknown)}"`));
    }
  }
};

const SHIELD_IDS_RULE = "a non-empty list of shield ids from 1 to 2^256 - 1";

const packShieldId = (shieldId: bigint): Result<string, DigestFieldError> =>
  shieldId === 0n
    ? Result.err(fieldError("shieldIds", SHIELD_IDS_RULE))
    : packUint256("shieldIds", shieldId).mapError(() => fieldError("shieldIds", SHIELD_IDS_RULE));

const packShieldIdsHash = (shieldIds: ReadonlyArray<bigint>): Result<string, DigestFieldError> =>
  shieldIds.length === 0
    ? Result.err(fieldError("shieldIds", SHIELD_IDS_RULE))
    : Result.all(shieldIds.map(packShieldId)).map((packed) =>
        hexBody(keccak256(`0x${packed.join("")}`)),
      );

export const encodeScreeningBatch = (batch: ScreeningBatch): Result<Hex, DigestFieldError> =>
  Result.gen(function* () {
    const domain = yield* proofChainDomain(batch);
    const decision = yield* decisionByte(batch.decision);
    const shieldIdsHash = yield* packShieldIdsHash(batch.shieldIds);
    const tag = hexBody(stringToHex(SCREENING_TAG));
    const encoded: Hex = `0x${tag}${hexBody(domain)}${decision}${shieldIdsHash}`;
    return Result.ok(encoded);
  });

export const screeningDigest = (batch: ScreeningBatch): Result<Hex, DigestFieldError> =>
  encodeScreeningBatch(batch).map((encoded) => keccak256(encoded));
