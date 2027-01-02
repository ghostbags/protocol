import type { DigestFieldError, SignedResultFields } from "@ghostbags/crypto";
import { resultDigest } from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import type { Hex } from "viem";
import { oneAtATime } from "../shared/one-at-a-time.ts";
import type { Committee, NodeId, NodeKey, NodeUrls } from "./config.ts";
import { committeeKey, COMMITTEE_SIZE, SIGNATURE_THRESHOLD } from "./config.ts";
import { COSIGN_PATH, signCosignRequest } from "./cosign.ts";
import type {
  BuildResult,
  CommitteeResult,
  PoolIdentity,
  ResultBuildError,
  ResultRequest,
} from "./result.ts";
import type { NodeSignature, ResultSigner, SignResultError } from "./signer.ts";
import { verifyNodeSignature } from "./signer.ts";
import type { UnlandedStore, UnlandedStoreWriteError } from "./unlanded-store.ts";
import type { WireCosignRequest } from "./wire.ts";
import { decodeNodeSignature, encodeCosignRequest } from "./wire.ts";

export class ResultNotLandedError extends TaggedError("ResultNotLandedError")<{
  nonce: bigint;
  message: string;
  cause?: unknown;
}> {}

export type LandResult = (result: CommitteeResult) => Promise<Result<void, ResultNotLandedError>>;

export type ResultServices = {
  readonly build: BuildResult;
  readonly land: LandResult;
  readonly pool?: PoolIdentity | undefined;
};

export class NotLeaderNodeError extends TaggedError("NotLeaderNodeError")<{
  nodeId: NodeId;
  leaderId: NodeId;
  message: string;
}> {}

export type CosignRefusal = {
  readonly nodeId: NodeId;
  readonly reason: string;
};

export class NotEnoughSignaturesError extends TaggedError("NotEnoughSignaturesError")<{
  nonce: bigint;
  signatures: number;
  threshold: number;
  refusals: ReadonlyArray<CosignRefusal>;
  message: string;
}> {}

export type SubmitError =
  | NotLeaderNodeError
  | ResultNotLandedError
  | ResultBuildError
  | DigestFieldError
  | NotEnoughSignaturesError
  | SignResultError
  | UnlandedStoreWriteError;

export type SubmitResult = (
  request: ResultRequest,
) => Promise<Result<CommitteeResult, SubmitError>>;

export type LeaderDeps = ResultServices & {
  readonly nodeId: NodeId;
  readonly leaderId: NodeId;
  readonly committee: Committee;
  readonly nodeUrls: NodeUrls;
  readonly cosignTimeoutMs: number;
  readonly key: NodeKey;
  readonly signer: ResultSigner;
  readonly onSigned?: ((request: ResultRequest, result: CommitteeResult) => void) | undefined;
  readonly unlanded: UnlandedStore;
  readonly lastUnlanded: CommitteeResult | undefined;
};

type CosignReply =
  | { readonly status: "signed"; readonly signature: NodeSignature }
  | { readonly status: "refused"; readonly refusal: CosignRefusal };

const NODE_IDS: ReadonlyArray<NodeId> = [1, 2, 3];

const cosignUrl = (nodeUrl: string): string => `${nodeUrl.replace(/\/+$/, "")}${COSIGN_PATH}`;

const refused = (nodeId: NodeId, reason: string): CosignReply => ({
  status: "refused",
  refusal: { nodeId, reason },
});

const isTimeout = (cause: unknown): boolean =>
  typeof cause === "object" &&
  cause !== null &&
  "name" in cause &&
  (cause.name === "TimeoutError" || cause.name === "AbortError");

const errorCode = (body: unknown): string =>
  typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
    ? body.error
    : "BadResponse";

type Expected = {
  readonly nodeId: NodeId;
  readonly publicKey: Uint8Array;
  readonly nonce: bigint;
  readonly digest: Hex;
};

const checkReply = (expected: Expected, body: unknown): CosignReply => {
  const signed = decodeNodeSignature(body);
  if (signed === undefined) {
    return refused(expected.nodeId, "BadResponse");
  }
  return signed.nodeId === expected.nodeId &&
    signed.nonce === expected.nonce &&
    signed.digest === expected.digest &&
    verifyNodeSignature(expected.publicKey, expected.digest, signed.signature)
    ? { status: "signed", signature: signed }
    : refused(expected.nodeId, "BadSignature");
};

type Reply = { readonly status: number; readonly body: unknown };

const readReply = async (
  response: Readonly<Pick<Response, "status" | "json">>,
): Promise<Reply> => ({
  status: response.status,
  body: (await Result.tryPromise(() => response.json())).unwrapOr(undefined),
});

const postCosign = async (
  nodeUrl: string,
  body: WireCosignRequest,
  timeoutMs: number,
): Promise<Result<Reply, unknown>> =>
  Result.tryPromise({
    try: async () =>
      readReply(
        await fetch(cosignUrl(nodeUrl), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        }),
      ),
    catch: (cause) => cause,
  });

const askCosigner = async (
  deps: LeaderDeps,
  expected: Expected,
  body: WireCosignRequest,
): Promise<CosignReply> =>
  (await postCosign(deps.nodeUrls[expected.nodeId - 1] ?? "", body, deps.cosignTimeoutMs)).match({
    ok: (reply) =>
      reply.status === 200
        ? checkReply(expected, reply.body)
        : refused(expected.nodeId, errorCode(reply.body)),
    err: (cause) => refused(expected.nodeId, isTimeout(cause) ? "Timeout" : "Unreachable"),
  });

const checkIsLeader = (deps: LeaderDeps): Result<void, NotLeaderNodeError> =>
  deps.nodeId === deps.leaderId
    ? Result.ok()
    : Result.err(
        new NotLeaderNodeError({
          nodeId: deps.nodeId,
          leaderId: deps.leaderId,
          message: `Node ${deps.nodeId} is not the Leader. Send the result to node ${deps.leaderId}.`,
        }),
      );

const collectCosignatures = async (
  deps: LeaderDeps,
  request: ResultRequest,
  fields: SignedResultFields,
  digest: Hex,
): Promise<ReadonlyArray<CosignReply>> => {
  const body = encodeCosignRequest({
    request,
    fields,
    leader: { nodeId: deps.nodeId, signature: signCosignRequest(deps.key, digest) },
  });
  return Promise.all(
    NODE_IDS.flatMap((nodeId) =>
      nodeId === deps.nodeId
        ? []
        : [
            askCosigner(
              deps,
              {
                nodeId,
                publicKey: committeeKey(deps.committee, nodeId),
                nonce: fields.nonce,
                digest,
              },
              body,
            ),
          ],
    ),
  );
};

const checkQuorum = (
  nonce: bigint,
  replies: ReadonlyArray<CosignReply>,
): Result<ReadonlyArray<NodeSignature>, NotEnoughSignaturesError> => {
  const cosignatures = replies.flatMap((reply) =>
    reply.status === "signed" ? [reply.signature] : [],
  );
  const refusals = replies.flatMap((reply) => (reply.status === "refused" ? [reply.refusal] : []));
  const signatures = cosignatures.length + 1;
  return signatures >= SIGNATURE_THRESHOLD
    ? Result.ok(cosignatures)
    : Result.err(
        new NotEnoughSignaturesError({
          nonce,
          signatures,
          threshold: SIGNATURE_THRESHOLD,
          refusals,
          message: `Only ${signatures} of ${COMMITTEE_SIZE} nodes would sign the result for nonce ${nonce}, and ${SIGNATURE_THRESHOLD} must sign. The Leader did not sign it.`,
        }),
      );
};

const byNode = (a: NodeSignature, b: NodeSignature): number => a.nodeId - b.nodeId;

export const createLeader = (deps: LeaderDeps): SubmitResult => {
  const exclusive = oneAtATime();
  let unlanded = deps.lastUnlanded;

  const keep = (result: CommitteeResult): Promise<Result<void, UnlandedStoreWriteError>> => {
    unlanded = result;
    return deps.unlanded.save(result);
  };

  const land = async (result: CommitteeResult): Promise<Result<void, ResultNotLandedError>> => {
    const landed = await deps.land(result);
    if (landed.isErr()) {
      return landed;
    }
    unlanded = undefined;
    (await deps.unlanded.clear()).unwrapOr(undefined);
    return landed;
  };

  const landPrevious = (): Promise<Result<void, ResultNotLandedError>> =>
    unlanded === undefined ? Promise.resolve(Result.ok()) : land(unlanded);

  const run = (request: ResultRequest) =>
    Result.gen(async function* () {
      yield* checkIsLeader(deps);
      yield* Result.await(landPrevious());
      const fields = yield* Result.await(deps.build(request));
      const digest = yield* resultDigest(fields);
      const replies = await collectCosignatures(deps, request, fields, digest);
      const cosignatures = yield* checkQuorum(fields.nonce, replies);
      const own = yield* Result.await(deps.signer.sign(fields));
      const result: CommitteeResult = {
        fields,
        digest,
        signatures: [own, ...cosignatures].toSorted(byNode),
      };
      yield* Result.await(keep(result));
      deps.onSigned?.(request, result);
      yield* Result.await(land(result));
      return Result.ok(result);
    });

  if (unlanded !== undefined) {
    void exclusive(landPrevious);
  }

  return (request) => exclusive(() => run(request));
};
