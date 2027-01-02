import type { ResultKind, SignedResultFields } from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import type { Address, Hex } from "viem";
import type { NodeSignature } from "./signer.ts";
import type { TransactCheckError } from "./transact.ts";

export type Json =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<Json>
  | { readonly [key: string]: Json };

export type ResultRequest = {
  readonly kind: ResultKind;
  readonly input: Json;
};

export class ResultBuildError extends TaggedError("ResultBuildError")<{
  kind: ResultKind;
  message: string;
  check?: Readonly<TransactCheckError>;
  cause?: unknown;
}> {}

export type BuildResult = (
  request: ResultRequest,
) => Promise<Result<SignedResultFields, ResultBuildError>>;

export type PoolIdentity = {
  readonly chainId: bigint;
  readonly address: Address;
};

export type CommitteeResult = {
  readonly fields: SignedResultFields;
  readonly digest: Hex;
  readonly signatures: ReadonlyArray<NodeSignature>;
};

export const buildNoResults: BuildResult = (request) =>
  Promise.resolve(
    Result.err(
      new ResultBuildError({
        kind: request.kind,
        message: `This node cannot build ${request.kind} results.`,
      }),
    ),
  );
