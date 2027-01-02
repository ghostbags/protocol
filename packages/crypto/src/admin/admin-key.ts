import { Result, TaggedError } from "better-result";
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

const adminKeyPair = (seed: Uint8Array): Result<KeyPair, InvalidAdminSeedError> =>
  seed.length === ADMIN_SEED_LENGTH
    ? Result.ok(SLH_DSA_SIGNER.keygen(seed))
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
    const signature = SLH_DSA_SIGNER.sign(message, secretKey);
    return Result.ok({
      digest,
      publicKey: bytesToHex(publicKey),
      signature: bytesToHex(signature),
      input: bytesToHex(SLH_DSA_SIGNER.encodeInput(publicKey, signature, message)),
    });
  });
