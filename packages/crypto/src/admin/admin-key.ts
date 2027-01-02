import { panic, Result, TaggedError } from "better-result";
import { bytesToHex, hexToBytes } from "viem";
import type { DigestFieldError } from "../digest/result-digest.ts";
import type { KeyPair } from "../keys/ml-dsa-65.ts";
import { SLH_DSA_SEED_LENGTH, SLH_DSA_SIGNER } from "../keys/slh-dsa.ts";
import type { Hex } from "../vectors/file.ts";
import { adminActionDigest } from "./admin-action.ts";
import type { AdminActionFields } from "./admin-action.ts";

export const ADMIN_SEED_LENGTH = SLH_DSA_SEED_LENGTH;

export class InvalidAdminSeedError extends TaggedError("InvalidAdminSeedError")<{
  length: number;
  message: string;
}> {}

export type AdminSignature = {
  readonly digest: Hex;
  readonly publicKey: Hex;
  readonly signature: Hex;
  readonly input: Hex;
};

export type SignAdminActionError = InvalidAdminSeedError | DigestFieldError;

const keyPairFromSeed = (seed: Uint8Array): KeyPair =>
  Result.try(() => SLH_DSA_SIGNER.keygen(seed)).match({
    ok: (pair) => pair,
    err: (error) => panic("SLH-DSA key generation failed for a 48-byte seed.", error.cause),
  });

const signDigest = (message: Uint8Array, secretKey: Uint8Array): Uint8Array =>
  Result.try(() => SLH_DSA_SIGNER.sign(message, secretKey)).match({
    ok: (signature) => signature,
    err: (error) =>
      panic("SLH-DSA signing failed with a key made from a checked seed.", error.cause),
  });

const adminKeyPair = (seed: Uint8Array): Result<KeyPair, InvalidAdminSeedError> =>
  seed.length === ADMIN_SEED_LENGTH
    ? Result.ok(keyPairFromSeed(seed))
    : Result.err(
        new InvalidAdminSeedError({
          length: seed.length,
          message: `An Admin seed has ${ADMIN_SEED_LENGTH} bytes, but this one has ${seed.length}.`,
        }),
      );

export const adminPublicKey = (seed: Uint8Array): Result<Hex, InvalidAdminSeedError> =>
  adminKeyPair(seed).map((pair) => bytesToHex(pair.publicKey));

export const signAdminAction = (
  seed: Uint8Array,
  fields: AdminActionFields,
): Result<AdminSignature, SignAdminActionError> =>
  Result.gen(function* () {
    const { publicKey, secretKey } = yield* adminKeyPair(seed);
    const digest = yield* adminActionDigest(fields);
    const message = hexToBytes(digest);
    const signature = signDigest(message, secretKey);
    return Result.ok({
      digest,
      publicKey: bytesToHex(publicKey),
      signature: bytesToHex(signature),
      input: bytesToHex(SLH_DSA_SIGNER.encodeInput(publicKey, signature, message)),
    });
  });
