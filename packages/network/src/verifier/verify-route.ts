import { Result, TaggedError } from "better-result";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Hex } from "viem";
import { concatHex, isHex, keccak256, stringToHex } from "viem";
import type { ClientIpSource, ClientRequest } from "../shared/client-ip.ts";
import { clientIp } from "../shared/client-ip.ts";
import { limitBody } from "../shared/http.ts";
import { encodePendingResult } from "../shared/pending-result.ts";
import type { WirePendingResult } from "../shared/pending-result.ts";
import type { RateLimiter } from "../shared/rate-limit.ts";
import type { Committee, NodeId, NodeKey, NodeUrls } from "./config.ts";
import { committeeKey } from "./config.ts";
import type { SubmitError, SubmitResult } from "./leader.ts";
import type { ProofStatus, ProofStatuses, Refusal } from "./proof-status.ts";
import { signMessage, verifyNodeSignature } from "./signer.ts";
import type {
  TransactCheckError,
  TransactDeps,
  VerifyRequest,
  VerifyRequestFormatError,
} from "./transact.ts";
import {
  cheapChecks,
  decodeVerifyRequest,
  proofHashOf,
  transactRequest,
  verifyRequestInput,
} from "./transact.ts";

export const VERIFY_PATH = "/verify";
export const STATUS_PATH = "/status";
export const NETWORK_FEE_PATH = "/network-fee";
export const FORWARD_TAG = "GhostBags.v1.forward";
export const FORWARDED_BY_HEADER = "x-ghostbags-forwarded-by";
export const FORWARD_SIGNATURE_HEADER = "x-ghostbags-forward-signature";

export type VerifyRouteDeps = {
  readonly nodeId: NodeId;
  readonly leaderId: NodeId;
  readonly committee: Committee;
  readonly nodeUrls: NodeUrls;
  readonly key: NodeKey;
  readonly transact: TransactDeps | undefined;
  readonly submit: SubmitResult;
  readonly statuses: ProofStatuses;
  readonly limiter: RateLimiter;
  readonly clientIp: ClientIpSource;
  readonly waitMs: number;
  readonly forwardTimeoutMs: number;
};

export type WireProofStatus =
  | { readonly proofHash: Hex; readonly status: "checking" }
  | {
      readonly proofHash: Hex;
      readonly status: "signed" | "landed";
      readonly result: WirePendingResult;
    }
  | {
      readonly proofHash: Hex;
      readonly status: "rejected";
      readonly error: string;
      readonly message: string;
    };

type Reply = {
  readonly status: ContentfulStatusCode;
  readonly body: unknown;
};

const refusal = (status: ContentfulStatusCode, error: string, message: string): Refusal => ({
  status,
  error,
  message,
});

const refused = (reason: Refusal): Reply => ({
  status: reason.status,
  body: { error: reason.error, message: reason.message },
});

export const checkRefusal = (error: Readonly<TransactCheckError>): Refusal =>
  error.match({
    VerifyRequestFormatError: (e) => refusal(400, "BadRequest", e.message),
    ProofTooLargeError: (e) => refusal(413, "ProofTooLarge", e.message),
    InvalidMemoError: (e) => refusal(422, "InvalidMemo", e.message),
    FeeTooLowError: (e) => refusal(422, "FeeTooLow", e.message),
    MemoHashMismatchError: (e) => refusal(422, "MemoHashMismatch", e.message),
    UnknownTokenError: (e) => refusal(422, "UnknownToken", e.message),
    UnknownRootError: (e) => refusal(422, "UnknownRoot", e.message),
    DuplicateNullifierError: (e) => refusal(422, "DuplicateNullifier", e.message),
    NullifierSpentError: (e) => refusal(409, "NullifierSpent", e.message),
    AppFeeTooHighError: (e) => refusal(422, "AppFeeTooHigh", e.message),
    TokenTransferRefusedError: (e) => refusal(422, "TokenTransferRefused", e.message),
    InvalidProofError: (e) => refusal(422, "InvalidProof", e.message),
    ChainReadError: () =>
      refusal(503, "ChainUnavailable", "This node cannot read the Pool now. Try again later."),
  });

const UNAVAILABLE = "This node cannot sign now. Try again later.";

export const submitRefusal = (error: Readonly<SubmitError>): Refusal =>
  error.match({
    NotLeaderNodeError: (e) => refusal(503, "NotLeader", e.message),
    ResultNotLandedError: () =>
      refusal(
        503,
        "PreviousResultNotLanded",
        "The Leader waits for an earlier result to land. Try again later.",
      ),
    ResultBuildError: (e) =>
      e.check === undefined ? refusal(422, "CannotBuild", e.message) : checkRefusal(e.check),
    DigestFieldError: (e) => refusal(500, "Internal", e.message),
    NotEnoughSignaturesError: (e) => refusal(503, "NotEnoughSignatures", e.message),
    NonceAlreadySignedError: () => refusal(503, "Unavailable", UNAVAILABLE),
    StaleNonceError: () => refusal(503, "Unavailable", UNAVAILABLE),
    NonceStoreWriteError: () => refusal(503, "Unavailable", UNAVAILABLE),
    UnlandedStoreWriteError: () => refusal(503, "Unavailable", UNAVAILABLE),
  });

export const wireProofStatus = (proofHash: Hex, status: ProofStatus): WireProofStatus => {
  switch (status.status) {
    case "checking":
      return { proofHash, status: "checking" };
    case "signed":
    case "landed":
      return { proofHash, status: status.status, result: encodePendingResult(status.result) };
    case "rejected":
      return {
        proofHash,
        status: "rejected",
        error: status.refusal.error,
        message: status.refusal.message,
      };
    default: {
      const unknown: never = status;
      return unknown;
    }
  }
};

const verifyReply = (proofHash: Hex, status: ProofStatus): Reply => {
  const body = wireProofStatus(proofHash, status);
  switch (status.status) {
    case "checking":
      return { status: 202, body };
    case "signed":
    case "landed":
      return { status: 200, body };
    case "rejected":
      return { status: status.refusal.status, body };
    default: {
      const unknown: never = status;
      return unknown;
    }
  }
};

export const forwardMessage = (proofHash: Hex): Hex =>
  keccak256(concatHex([stringToHex(FORWARD_TAG), proofHash]));

type Forward = { readonly nodeId: NodeId; readonly signature: Hex };

type Headers = { readonly header: (name: string) => string | undefined };

const readForward = (req: Headers): Forward | undefined => {
  const nodeId = Number(req.header(FORWARDED_BY_HEADER));
  const signature = req.header(FORWARD_SIGNATURE_HEADER);
  return (nodeId === 1 || nodeId === 2 || nodeId === 3) &&
    signature !== undefined &&
    isHex(signature, { strict: true })
    ? { nodeId, signature }
    : undefined;
};

const hasForwardHeader = (req: Headers): boolean =>
  req.header(FORWARDED_BY_HEADER) !== undefined ||
  req.header(FORWARD_SIGNATURE_HEADER) !== undefined;

export class BadForwardSignatureError extends TaggedError("BadForwardSignatureError")<{
  message: string;
}> {}

export class BadJsonError extends TaggedError("BadJsonError")<{
  message: string;
}> {}

const checkForward = (
  deps: VerifyRouteDeps,
  forward: Forward | undefined,
  proofHash: Hex,
): Result<void, BadForwardSignatureError> =>
  forward !== undefined &&
  forward.nodeId !== deps.nodeId &&
  verifyNodeSignature(
    committeeKey(deps.committee, forward.nodeId),
    forwardMessage(proofHash),
    forward.signature,
  )
    ? Result.ok()
    : Result.err(
        new BadForwardSignatureError({
          message:
            "The forward headers are not a valid signature of another node of the Committee.",
        }),
      );

const leaderUrl = (deps: VerifyRouteDeps, path: string): string =>
  `${(deps.nodeUrls[deps.leaderId - 1] ?? "").replace(/\/+$/, "")}${path}`;

const LEADER_UNAVAILABLE = refused(
  refusal(503, "LeaderUnavailable", "This node cannot reach the Leader. Try again later."),
);

const statusCode = (status: number): ContentfulStatusCode =>
  CONTENTFUL_CODES.find((code) => code === status) ?? 502;

const CONTENTFUL_CODES: ReadonlyArray<ContentfulStatusCode> = [
  200, 202, 400, 403, 404, 409, 413, 422, 429, 500, 502, 503,
];

type RelayInit = {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly timeoutMs: number;
};

const relay = async (url: string, init: RelayInit): Promise<Reply> =>
  (
    await Result.tryPromise(async () => {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(init.timeoutMs),
      });
      const body: unknown = await response.json();
      return { status: statusCode(response.status), body };
    })
  ).unwrapOr(LEADER_UNAVAILABLE);

const forwardVerify = (deps: VerifyRouteDeps, request: VerifyRequest, proofHash: Hex) =>
  relay(leaderUrl(deps, VERIFY_PATH), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [FORWARDED_BY_HEADER]: String(deps.nodeId),
      [FORWARD_SIGNATURE_HEADER]: signMessage(deps.key, forwardMessage(proofHash)),
    },
    body: JSON.stringify(verifyRequestInput(request)),
    timeoutMs: deps.forwardTimeoutMs,
  });

const forwardStatus = (deps: VerifyRouteDeps, proofHash: Hex) =>
  relay(leaderUrl(deps, `${STATUS_PATH}/${proofHash}`), {
    timeoutMs: deps.forwardTimeoutMs,
  });

const isStateChange = (error: Readonly<TransactCheckError>): boolean =>
  error._tag === "NullifierSpentError" || error._tag === "UnknownRootError";

const leaderVerify = async (
  deps: VerifyRouteDeps,
  transact: TransactDeps,
  request: VerifyRequest,
  proofHash: Hex,
): Promise<Reply> => {
  const known = deps.statuses.get(proofHash);
  if (known !== undefined && known.status !== "rejected") {
    return verifyReply(proofHash, known);
  }
  const checked = await cheapChecks(transact, request);
  if (checked.isErr()) {
    return refused(checkRefusal(checked.error));
  }
  if (deps.statuses.begin(proofHash)) {
    void deps.submit(transactRequest(request)).then((submitted) => {
      if (submitted.isErr()) {
        deps.statuses.reject(proofHash, submitRefusal(submitted.error));
      }
    });
  }
  const status = await deps.statuses.settled(proofHash, deps.waitMs);
  return verifyReply(proofHash, status ?? { status: "checking" });
};

const knownToLeader = async (deps: VerifyRouteDeps, proofHash: Hex): Promise<Reply | undefined> => {
  const reply = await forwardStatus(deps, proofHash);
  return reply.status === 200 ? { status: 200, body: reply.body } : undefined;
};

const cosignerVerify = async (
  deps: VerifyRouteDeps,
  transact: TransactDeps,
  request: VerifyRequest,
  proofHash: Hex,
): Promise<Reply> => {
  const checked = await cheapChecks(transact, request);
  if (checked.isErr()) {
    const known = isStateChange(checked.error) ? await knownToLeader(deps, proofHash) : undefined;
    return known ?? refused(checkRefusal(checked.error));
  }
  return forwardVerify(deps, request, proofHash);
};

const NOT_CONFIGURED = refused(
  refusal(503, "NotConfigured", "This node has no Pool to check private sends for."),
);

const NOT_LEADER_FORWARD = refused(
  refusal(409, "NotLeader", "This node is not the Leader, so it does not take forwarded proofs."),
);

const BAD_JSON = new BadJsonError({ message: "The body is not valid JSON." });

const rateLimited = (retryAfterMs: number): Reply =>
  refused(
    refusal(
      429,
      "RateLimited",
      `This address sent too many proofs. Try again in ${Math.ceil(retryAfterMs / 1000)} s.`,
    ),
  );

type ReadBody = () => Promise<Result<unknown, BadJsonError>>;

type IntakeError = BadJsonError | VerifyRequestFormatError | BadForwardSignatureError;

type Intake = {
  readonly request: VerifyRequest;
  readonly proofHash: Hex;
};

const intakeRefusal = (error: Readonly<IntakeError>): Refusal =>
  error.match({
    BadJsonError: (e) => refusal(400, "BadRequest", e.message),
    VerifyRequestFormatError: (e) => checkRefusal(e),
    BadForwardSignatureError: (e) => refusal(403, "BadForwardSignature", e.message),
  });

const readIntake = (
  deps: VerifyRouteDeps,
  c: ClientRequest,
  forwarded: boolean,
  readBody: ReadBody,
): Promise<Result<Intake, IntakeError>> =>
  Result.gen(async function* () {
    const body = yield* Result.await(readBody());
    const request = yield* decodeVerifyRequest(body);
    const proofHash = proofHashOf(request);
    if (forwarded) {
      yield* checkForward(deps, readForward(c.req), proofHash);
    }
    return Result.ok({ request, proofHash });
  });

const handleVerify = async (
  deps: VerifyRouteDeps,
  c: ClientRequest,
  readBody: ReadBody,
): Promise<Reply> => {
  const forwarded = hasForwardHeader(c.req);
  const client = clientIp(deps.clientIp, c) ?? "unknown";
  const decision = forwarded ? deps.limiter.check(client) : deps.limiter.take(client);
  if (decision.status === "limited") {
    return rateLimited(decision.retryAfterMs);
  }
  const transact = deps.transact;
  if (transact === undefined) {
    return NOT_CONFIGURED;
  }
  const intake = await readIntake(deps, c, forwarded, readBody);
  if (intake.isErr()) {
    if (forwarded) {
      deps.limiter.take(client);
    }
    return refused(intakeRefusal(intake.error));
  }
  const { request, proofHash } = intake.value;
  if (forwarded && deps.nodeId !== deps.leaderId) {
    return NOT_LEADER_FORWARD;
  }
  return deps.nodeId === deps.leaderId
    ? leaderVerify(deps, transact, request, proofHash)
    : cosignerVerify(deps, transact, request, proofHash);
};

const PROOF_HASH = /^0x[0-9a-fA-F]{64}$/;

const isProofHash = (value: string): value is Hex => PROOF_HASH.test(value);

const handleStatus = async (deps: VerifyRouteDeps, value: string): Promise<Reply> => {
  if (!isProofHash(value)) {
    return refused(refusal(400, "InvalidProofHash", "A proof hash is 0x and then 64 hex digits."));
  }
  const proofHash: Hex = `0x${value.slice(2).toLowerCase()}`;
  if (deps.nodeId !== deps.leaderId) {
    return forwardStatus(deps, proofHash);
  }
  const status = deps.statuses.get(proofHash);
  return status === undefined
    ? refused(refusal(404, "UnknownProof", "The Leader has no proof with this hash."))
    : { status: 200, body: wireProofStatus(proofHash, status) };
};

const networkFeeReply = (deps: VerifyRouteDeps): Reply =>
  deps.transact === undefined
    ? NOT_CONFIGURED
    : { status: 200, body: { networkFee: deps.transact.networkFee.toString() } };

export const maxVerifyBodyBytes = (maxProofBytes: number): number => 2 * maxProofBytes + 64 * 1024;

export const maxInternalBodyBytes = (maxProofBytes: number): number =>
  2 * maxVerifyBodyBytes(maxProofBytes);

export const verifyRoutes = (deps: VerifyRouteDeps, maxBodyBytes: number) =>
  new Hono()
    .post(VERIFY_PATH, limitBody(maxBodyBytes), async (c) => {
      const reply = await handleVerify(deps, c, () =>
        Result.tryPromise({ try: () => c.req.json(), catch: () => BAD_JSON }),
      );
      return c.json(reply.body, reply.status);
    })
    .get(`${STATUS_PATH}/:proofHash`, async (c) => {
      const reply = await handleStatus(deps, c.req.param("proofHash"));
      return c.json(reply.body, reply.status);
    })
    .get(NETWORK_FEE_PATH, (c) => {
      const reply = networkFeeReply(deps);
      return c.json(reply.body, reply.status);
    });
