import type { DigestFieldError } from "@ghostbags/crypto";
import { screeningDigest } from "@ghostbags/crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { panic, Result } from "better-result";
import type { Address, Hex } from "viem";
import { bytesToHex, encodeAbiParameters, hexToBytes } from "viem";
import type { ScreeningPlan } from "./batches.ts";

export type ScreenerKey = {
  readonly publicKey: Hex;
  readonly secretKey: Uint8Array;
};

export const screenerKeyFromSeed = (seed: Uint8Array): ScreenerKey =>
  Result.try(() => ml_dsa65.keygen(seed)).match({
    ok: ({ publicKey, secretKey }) => ({ publicKey: bytesToHex(publicKey), secretKey }),
    err: (error) => panic("ML-DSA-65 key generation failed for a 32-byte seed.", error.cause),
  });

export type BatchSignerDeps = {
  readonly key: ScreenerKey;
  readonly chainId: bigint;
  readonly pool: Address;
};

export type SignScreeningBatch = (plan: ScreeningPlan) => Result<Hex, DigestFieldError>;

const signDigest = (key: ScreenerKey, digest: Hex): Hex =>
  Result.try(() => ml_dsa65.sign(hexToBytes(digest), key.secretKey)).match({
    ok: (signature) => bytesToHex(signature),
    err: (error) => panic("ML-DSA-65 signing failed with a key from keygen.", error.cause),
  });

export const encodeScreenerSignature = (publicKey: Hex, mlDsaSignature: Hex): Hex =>
  encodeAbiParameters([{ type: "bytes" }, { type: "bytes" }], [publicKey, mlDsaSignature]);

export const batchSigner =
  (deps: BatchSignerDeps): SignScreeningBatch =>
  (plan) =>
    screeningDigest({
      chainId: deps.chainId,
      pool: deps.pool,
      decision: plan.decision,
      shieldIds: plan.shieldIds,
    }).map((digest) => encodeScreenerSignature(deps.key.publicKey, signDigest(deps.key, digest)));
