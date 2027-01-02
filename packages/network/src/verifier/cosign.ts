import type { DigestFieldError, SignedResultFields } from "@ghostbags/crypto";
import { resultDigest } from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Hex } from "viem";
import { concatHex, keccak256, stringToHex } from "viem";
import type { ErrorBody } from "../shared/http.ts";
import { limitBody } from "../shared/http.ts";
import type { Committee, NodeId, NodeKey } from "./config.ts";
import { committeeKey } from "./config.ts";
import type { BuildResult, ResultBuildError } from "./result.ts";
import type { NodeSignature, ResultSigner, SignResultError } from "./signer.ts";
import { signMessage, verifyNodeSignature } from "./signer.ts";
import type { CosignRequest, WireNodeSignature } from "./wire.ts";
import { CosignRequestFormatError, decodeCosignRequest, encodeNodeSignature } from "./wire.ts";

export const COSIGN_PATH = "/internal/cosign";

export const COSIGN_REQUEST_TAG = "GhostBags.v1.cosign";

export const cosignRequestMessage = (digest: Hex): Hex =>
  keccak256(concatHex([stringToHex(COSIGN_REQUEST_TAG), digest]));

export const signCosignRequest = (key: NodeKey, digest: Hex): Hex =>
  signMessage(key, cosignRequestMessage(digest));

export type CosignDeps = {
  readonly nodeId: NodeId;
  readonly leaderId: NodeId;
  readonly committee: Committee;
  readonly signer: ResultSigner;
  readonly build: BuildResult;
};

export class NotCosignerError extends TaggedError("NotCosignerError")<{
  nodeId: NodeId;
  message: string;
}> {}

export class NotLeaderError extends TaggedError("NotLeaderError")<{
  leaderId: NodeId;
  sender: NodeId;
  message: string;
}> {}

export class LeaderSignatureError extends TaggedError("LeaderSignatureError")<{
  leaderId: NodeId;
  message: string;
}> {}

export class ResultMismatchError extends TaggedError("ResultMismatchError")<{
  nonce: bigint;
  proposedDigest: Hex;
  recomputedDigest: Hex;
  message: string;
}> {}

export type CosignError =
  | CosignRequestFormatError
  | NotCosignerError
  | NotLeaderError
  | DigestFieldError
  | LeaderSignatureError
  | ResultBuildError
  | ResultMismatchError
  | SignResultError;

const checkCosigner = (deps: CosignDeps): Result<void, NotCosignerError> =>
  deps.nodeId === deps.leaderId
    ? Result.err(
        new NotCosignerError({
          nodeId: deps.nodeId,
          message: `Node ${deps.nodeId} is the Leader, so it does not co-sign.`,
        }),
      )
    : Result.ok();

const checkLeader = (deps: CosignDeps, cosign: CosignRequest): Result<void, NotLeaderError> =>
  cosign.leader.nodeId === deps.leaderId
    ? Result.ok()
    : Result.err(
        new NotLeaderError({
          leaderId: deps.leaderId,
          sender: cosign.leader.nodeId,
          message: `Node ${cosign.leader.nodeId} is not the Leader. This node co-signs only for node ${deps.leaderId}.`,
        }),
      );

const checkLeaderSignature = (
  deps: CosignDeps,
  cosign: CosignRequest,
  digest: Hex,
): Result<void, LeaderSignatureError> =>
  verifyNodeSignature(
    committeeKey(deps.committee, deps.leaderId),
    cosignRequestMessage(digest),
    cosign.leader.signature,
  )
    ? Result.ok()
    : Result.err(
        new LeaderSignatureError({
          leaderId: deps.leaderId,
          message: `The Leader signature is not a valid signature of node ${deps.leaderId} on the co-sign request.`,
        }),
      );

const checkSameResult = (
  proposed: SignedResultFields,
  proposedDigest: Hex,
  recomputed: SignedResultFields,
): Result<Hex, ResultMismatchError | DigestFieldError> =>
  resultDigest(recomputed).andThen((recomputedDigest) =>
    recomputedDigest === proposedDigest
      ? Result.ok(recomputedDigest)
      : Result.err(
          new ResultMismatchError({
            nonce: proposed.nonce,
            proposedDigest,
            recomputedDigest,
            message: `The result for nonce ${proposed.nonce} is not the result that this node recomputes.`,
          }),
        ),
  );

export const cosign =
  (deps: CosignDeps) =>
  (body: Result<unknown, CosignRequestFormatError>): Promise<Result<NodeSignature, CosignError>> =>
    Result.gen(async function* () {
      const request = yield* body.andThen(decodeCosignRequest);
      yield* checkCosigner(deps);
      yield* checkLeader(deps, request);
      const digest = yield* resultDigest(request.fields);
      yield* checkLeaderSignature(deps, request, digest);
      const recomputed = yield* Result.await(deps.build(request.request));
      yield* checkSameResult(request.fields, digest, recomputed);
      const signed = yield* Result.await(deps.signer.sign(recomputed));
      return Result.ok(signed);
    });

export type CosignResponse = {
  readonly status: ContentfulStatusCode;
  readonly body: WireNodeSignature | ErrorBody;
};

const failure = (status: ContentfulStatusCode, error: string, message: string): CosignResponse => ({
  status,
  body: { error, message },
});

const UNAVAILABLE =
  "This node cannot store its signed nonce, so it does not sign. Try again later.";

export const cosignResponse = (result: Result<NodeSignature, CosignError>): CosignResponse =>
  result.match({
    ok: (signed) => ({ status: 200, body: encodeNodeSignature(signed) }),
    err: (error) =>
      error.match({
        CosignRequestFormatError: (e) => failure(400, "BadRequest", e.message),
        DigestFieldError: (e) => failure(400, "BadRequest", e.message),
        NotLeaderError: (e) => failure(403, "NotLeader", e.message),
        LeaderSignatureError: (e) => failure(403, "BadLeaderSignature", e.message),
        NotCosignerError: (e) => failure(409, "NotCosigner", e.message),
        NonceAlreadySignedError: (e) => failure(409, "NonceAlreadySigned", e.message),
        StaleNonceError: (e) => failure(409, "StaleNonce", e.message),
        ResultBuildError: (e) =>
          failure(
            422,
            "CannotRecompute",
            `This node cannot recompute the ${e.kind} result, so it does not sign it.`,
          ),
        ResultMismatchError: (e) => failure(422, "ResultMismatch", e.message),
        NonceStoreWriteError: () => failure(503, "Unavailable", UNAVAILABLE),
      }),
  });

const BAD_JSON = new CosignRequestFormatError({ message: "The body is not valid JSON." });

export const DEFAULT_INTERNAL_BODY_BYTES = 2_097_152;

export const cosignRoutes = (deps: CosignDeps, maxBodyBytes: number) => {
  const run = cosign(deps);
  return new Hono().post(COSIGN_PATH, limitBody(maxBodyBytes), async (c) => {
    const body = await Result.tryPromise({ try: () => c.req.json(), catch: () => BAD_JSON });
    const response = cosignResponse(await run(body));
    return c.json(response.body, response.status);
  });
};
