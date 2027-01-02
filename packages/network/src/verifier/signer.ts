import type { DigestFieldError, SignedResultFields } from "@ghostbags/crypto";
import { resultDigest } from "@ghostbags/crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { panic, Result, TaggedError } from "better-result";
import type { Hex } from "viem";
import { bytesToHex, hexToBytes } from "viem";
import type { NodeId, NodeKey } from "./config.ts";
import type {
  NonceStore,
  NonceStoreReadError,
  NonceStoreWriteError,
  SignedNonce,
} from "./nonce-store.ts";

export type NodeSignature = SignedNonce & {
  readonly nodeId: NodeId;
};

export class NonceAlreadySignedError extends TaggedError("NonceAlreadySignedError")<{
  nonce: bigint;
  signedDigest: Hex;
  message: string;
}> {}

export class StaleNonceError extends TaggedError("StaleNonceError")<{
  nonce: bigint;
  lastNonce: bigint;
  message: string;
}> {}

export type SignResultError =
  | DigestFieldError
  | NonceAlreadySignedError
  | StaleNonceError
  | NonceStoreWriteError;

export type ResultSigner = {
  readonly sign: (fields: SignedResultFields) => Promise<Result<NodeSignature, SignResultError>>;
  readonly lastNonce: () => bigint | undefined;
};

export type ResultSignerDeps = {
  readonly nodeId: NodeId;
  readonly key: NodeKey;
  readonly store: NonceStore;
};

type SignDecision =
  | { readonly status: "sign" }
  | { readonly status: "repeat"; readonly signed: SignedNonce };

export const decideSigning = (
  last: SignedNonce | undefined,
  nonce: bigint,
  digest: Hex,
): Result<SignDecision, NonceAlreadySignedError | StaleNonceError> => {
  if (last === undefined || nonce > last.nonce) {
    return Result.ok({ status: "sign" });
  }
  if (nonce < last.nonce) {
    return Result.err(
      new StaleNonceError({
        nonce,
        lastNonce: last.nonce,
        message: `This node has signed nonce ${last.nonce}, so it does not sign the older nonce ${nonce}.`,
      }),
    );
  }
  return last.digest === digest
    ? Result.ok({ status: "repeat", signed: last })
    : Result.err(
        new NonceAlreadySignedError({
          nonce,
          signedDigest: last.digest,
          message: `This node has signed a different result for nonce ${nonce}.`,
        }),
      );
};

const signDigest = (key: NodeKey, digest: Hex): Hex =>
  Result.try(() => ml_dsa65.sign(hexToBytes(digest), key.secretKey)).match({
    ok: (signature) => bytesToHex(signature),
    err: (error) => panic("ML-DSA-65 signing failed with a key from keygen.", error.cause),
  });

export const verifyNodeSignature = (publicKey: Uint8Array, digest: Hex, signature: Hex): boolean =>
  Result.try(() => ml_dsa65.verify(hexToBytes(signature), hexToBytes(digest), publicKey)).unwrapOr(
    false,
  );

const serialize = () => {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task);
    tail = run.catch(() => undefined);
    return run;
  };
};

export const openResultSigner = async (
  deps: ResultSignerDeps,
): Promise<Result<ResultSigner, NonceStoreReadError>> => {
  const loaded = await deps.store.load();
  if (loaded.isErr()) {
    return Result.err(loaded.error);
  }
  let last = loaded.value;
  const exclusive = serialize();

  const signNew = async (
    nonce: bigint,
    digest: Hex,
  ): Promise<Result<SignedNonce, NonceStoreWriteError>> => {
    const signed: SignedNonce = { nonce, digest, signature: signDigest(deps.key, digest) };
    const saved = await deps.store.save(signed);
    return saved.map(() => {
      last = signed;
      return signed;
    });
  };

  const signFields = (fields: SignedResultFields) =>
    Result.gen(async function* () {
      const digest = yield* resultDigest(fields);
      const decision = yield* decideSigning(last, fields.nonce, digest);
      const signed =
        decision.status === "repeat"
          ? decision.signed
          : yield* Result.await(signNew(fields.nonce, digest));
      return Result.ok({ ...signed, nodeId: deps.nodeId });
    });

  return Result.ok({
    sign: (fields) => exclusive(() => signFields(fields)),
    lastNonce: () => last?.nonce,
  });
};
