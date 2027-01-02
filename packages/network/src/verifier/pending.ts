import type { DigestFieldError } from "@ghostbags/crypto";
import { resultDigest } from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { SSEStreamingApi } from "hono/streaming";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Hex } from "viem";
import { bytesToHex } from "viem";
import type { ErrorBody } from "../shared/http.ts";
import { limitBody } from "../shared/http.ts";
import { oneAtATime } from "../shared/one-at-a-time.ts";
import type { PendingResult, PendingSignature } from "../shared/pending-result.ts";
import {
  decodePendingResult,
  encodePendingResult,
  PENDING_EVENT,
  PendingResultFormatError,
} from "../shared/pending-result.ts";
import type { Committee, NodeId, NodeUrls } from "./config.ts";
import { committeeKey, SIGNATURE_THRESHOLD } from "./config.ts";
import type { PoolIdentity } from "./result.ts";
import { verifyNodeSignature } from "./signer.ts";

export const PENDING_PATH = "/pending";
export const PENDING_PUSH_PATH = "/internal/pending";
export const PENDING_KEEP_ALIVE_MS = 15_000;
export const KEEP_ALIVE_COMMENT = ": keep-alive\n\n";

export type PendingListener = (result: PendingResult) => void;

export type PendingFeed = {
  readonly publish: (result: PendingResult) => boolean;
  readonly landed: (nonce: bigint) => void;
  readonly waiting: () => PendingResult | undefined;
  readonly subscribe: (listener: PendingListener) => () => void;
};

export const createPendingFeed = (): PendingFeed => {
  const listeners = new Set<PendingListener>();
  let highest: PendingResult | undefined;
  let waiting: PendingResult | undefined;

  const isStale = (result: PendingResult): boolean =>
    highest !== undefined &&
    (result.fields.nonce < highest.fields.nonce ||
      (result.fields.nonce === highest.fields.nonce && result.digest !== highest.digest));

  return {
    publish: (result) => {
      if (isStale(result)) {
        return false;
      }
      highest = result;
      waiting = result;
      for (const listener of listeners) {
        listener(result);
      }
      return true;
    },
    landed: (nonce) => {
      if (waiting !== undefined && waiting.fields.nonce <= nonce) {
        waiting = undefined;
      }
    },
    waiting: () => waiting,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

export class PendingDigestMismatchError extends TaggedError("PendingDigestMismatchError")<{
  nonce: bigint;
  message: string;
}> {}

export class PendingSignaturesError extends TaggedError("PendingSignaturesError")<{
  nonce: bigint;
  message: string;
}> {}

export class StalePendingResultError extends TaggedError("StalePendingResultError")<{
  nonce: bigint;
  message: string;
}> {}

export class OtherPoolResultError extends TaggedError("OtherPoolResultError")<{
  nonce: bigint;
  chainId: bigint;
  pool: Hex;
  message: string;
}> {}

export type AcceptPendingError =
  | PendingResultFormatError
  | OtherPoolResultError
  | DigestFieldError
  | PendingDigestMismatchError
  | PendingSignaturesError
  | StalePendingResultError;

export type PendingDeps = {
  readonly committee: Committee;
  readonly feed: PendingFeed;
  readonly pool?: PoolIdentity | undefined;
  readonly keepAliveMs?: number | undefined;
};

const isOwnPool = (pool: PoolIdentity, result: PendingResult): boolean =>
  result.fields.chainId === pool.chainId &&
  result.fields.pool.toLowerCase() === pool.address.toLowerCase();

const checkPool = (
  pool: PoolIdentity | undefined,
  result: PendingResult,
): Result<PendingResult, OtherPoolResultError> =>
  pool === undefined || isOwnPool(pool, result)
    ? Result.ok(result)
    : Result.err(
        new OtherPoolResultError({
          nonce: result.fields.nonce,
          chainId: result.fields.chainId,
          pool: result.fields.pool,
          message: `This node serves the Pool ${pool.address} on chain ${pool.chainId}, not the Pool ${result.fields.pool} on chain ${result.fields.chainId}.`,
        }),
      );

const checkDigest = (
  result: PendingResult,
  digest: Hex,
): Result<PendingResult, PendingDigestMismatchError> =>
  digest === result.digest
    ? Result.ok(result)
    : Result.err(
        new PendingDigestMismatchError({
          nonce: result.fields.nonce,
          message: `The digest of the pending result for nonce ${result.fields.nonce} is not the digest of its fields.`,
        }),
      );

const isAscending = (signatures: ReadonlyArray<PendingSignature>): boolean =>
  signatures.every((signed, at) => at === 0 || (signatures[at - 1]?.nodeId ?? 0) < signed.nodeId);

const isValidSignature = (committee: Committee, digest: Hex, signed: PendingSignature): boolean => {
  const publicKey = committeeKey(committee, signed.nodeId);
  return (
    bytesToHex(publicKey) === signed.publicKey.toLowerCase() &&
    verifyNodeSignature(publicKey, digest, signed.signature)
  );
};

const checkSignatures = (
  committee: Committee,
  result: PendingResult,
): Result<PendingResult, PendingSignaturesError> =>
  result.signatures.length >= SIGNATURE_THRESHOLD &&
  isAscending(result.signatures) &&
  result.signatures.every((signed) => isValidSignature(committee, result.digest, signed))
    ? Result.ok(result)
    : Result.err(
        new PendingSignaturesError({
          nonce: result.fields.nonce,
          message: `A pending result needs at least ${SIGNATURE_THRESHOLD} valid committee signatures in ascending node order.`,
        }),
      );

const publishIn = (
  feed: PendingFeed,
  result: PendingResult,
): Result<PendingResult, StalePendingResultError> =>
  feed.publish(result)
    ? Result.ok(result)
    : Result.err(
        new StalePendingResultError({
          nonce: result.fields.nonce,
          message: `This node has a newer or a different result for nonce ${result.fields.nonce}.`,
        }),
      );

export const acceptPending =
  (deps: PendingDeps) =>
  (body: Result<unknown, PendingResultFormatError>): Result<PendingResult, AcceptPendingError> =>
    Result.gen(function* () {
      const result = yield* body.andThen(decodePendingResult);
      yield* checkPool(deps.pool, result);
      const digest = yield* resultDigest(result.fields);
      yield* checkDigest(result, digest);
      yield* checkSignatures(deps.committee, result);
      yield* publishIn(deps.feed, result);
      return Result.ok(result);
    });

export type AcceptedPending = {
  readonly nonce: string;
  readonly digest: Hex;
};

export type PendingResponse = {
  readonly status: ContentfulStatusCode;
  readonly body: AcceptedPending | ErrorBody;
};

const failure = (
  status: ContentfulStatusCode,
  error: string,
  message: string,
): PendingResponse => ({
  status,
  body: { error, message },
});

export const pendingResponse = (
  result: Result<PendingResult, AcceptPendingError>,
): PendingResponse =>
  result.match({
    ok: (pending) => ({
      status: 200,
      body: { nonce: pending.fields.nonce.toString(), digest: pending.digest },
    }),
    err: (error) =>
      error.match({
        PendingResultFormatError: (e) => failure(400, "BadRequest", e.message),
        OtherPoolResultError: (e) => failure(422, "OtherPool", e.message),
        DigestFieldError: (e) => failure(400, "BadRequest", e.message),
        PendingDigestMismatchError: (e) => failure(422, "DigestMismatch", e.message),
        PendingSignaturesError: (e) => failure(422, "BadSignatures", e.message),
        StalePendingResultError: (e) => failure(409, "StaleResult", e.message),
      }),
  });

const BAD_JSON = new PendingResultFormatError({ message: "The body is not valid JSON." });

type PendingStream = Readonly<Pick<SSEStreamingApi, "writeSSE" | "write" | "onAbort" | "aborted">>;

const written = async (write: () => Promise<void>): Promise<boolean> =>
  (await Result.tryPromise(write)).isOk();

const writeResult = (stream: PendingStream, result: PendingResult): Promise<boolean> =>
  written(() =>
    stream.writeSSE({
      event: PENDING_EVENT,
      id: result.fields.nonce.toString(),
      data: JSON.stringify(encodePendingResult(result)),
    }),
  );

const writeKeepAlive = (stream: PendingStream): Promise<boolean> =>
  written(async () => {
    await stream.write(KEEP_ALIVE_COMMENT);
  });

const untilAborted = (stream: PendingStream): Promise<void> =>
  new Promise((done) => {
    stream.onAbort(done);
    if (stream.aborted) {
      done();
    }
  });

const streamPending = async (
  stream: PendingStream,
  feed: PendingFeed,
  keepAliveMs: number,
): Promise<void> => {
  const write = oneAtATime();
  const waiting = feed.waiting();
  const sent =
    waiting === undefined ? Promise.resolve() : write(() => writeResult(stream, waiting));
  const unsubscribe = feed.subscribe((result) => {
    void write(() => writeResult(stream, result));
  });
  const timer = setInterval(() => {
    void write(() => writeKeepAlive(stream));
  }, keepAliveMs);
  await sent;
  await untilAborted(stream);
  clearInterval(timer);
  unsubscribe();
};

export const pendingRoutes = (deps: PendingDeps, maxBodyBytes: number) => {
  const accept = acceptPending(deps);
  const keepAliveMs = deps.keepAliveMs ?? PENDING_KEEP_ALIVE_MS;
  return new Hono()
    .get(PENDING_PATH, (c) =>
      streamSSE(c, (stream) => streamPending(stream, deps.feed, keepAliveMs)),
    )
    .post(PENDING_PUSH_PATH, limitBody(maxBodyBytes), async (c) => {
      const body = await Result.tryPromise({ try: () => c.req.json(), catch: () => BAD_JSON });
      const response = pendingResponse(accept(body));
      return c.json(response.body, response.status);
    });
};

export type PushDeps = {
  readonly nodeId: NodeId;
  readonly nodeUrls: NodeUrls;
  readonly timeoutMs: number;
};

export type PushOutcome = {
  readonly nodeId: NodeId;
  readonly accepted: boolean;
};

const NODE_IDS: ReadonlyArray<NodeId> = [1, 2, 3];

const pushUrl = (nodeUrl: string): string => `${nodeUrl.replace(/\/+$/, "")}${PENDING_PUSH_PATH}`;

const pushTo = async (
  nodeId: NodeId,
  nodeUrl: string,
  body: string,
  timeoutMs: number,
): Promise<PushOutcome> => {
  const response = await Result.tryPromise(async () => {
    const reply = await fetch(pushUrl(nodeUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    await reply.body?.cancel();
    return reply.status;
  });
  return { nodeId, accepted: response.isOk() && response.value === 200 };
};

export const pushToPeers = (
  deps: PushDeps,
  result: PendingResult,
): Promise<ReadonlyArray<PushOutcome>> => {
  const body = JSON.stringify(encodePendingResult(result));
  return Promise.all(
    NODE_IDS.flatMap((nodeId) =>
      nodeId === deps.nodeId
        ? []
        : [pushTo(nodeId, deps.nodeUrls[nodeId - 1] ?? "", body, deps.timeoutMs)],
    ),
  );
};
