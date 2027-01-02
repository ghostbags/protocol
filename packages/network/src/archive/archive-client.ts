import { Result } from "better-result";
import type { Hex } from "viem";
import { isEnvSet } from "../indexer/config.ts";
import { readHttpUrl } from "../shared/env.ts";
import type { Env, EnvError } from "../shared/env.ts";
import { encodePendingResult, toPendingResult } from "../shared/pending-result.ts";
import type { Committee } from "../verifier/config.ts";
import type { CommitteeResult, ResultRequest } from "../verifier/result.ts";
import { decodeVerifyRequest } from "../verifier/transact.ts";
import type { WireProofUpload } from "./upload.ts";
import type { QueuedUpload, UploadQueue } from "./upload-queue.ts";

export const ARCHIVE_URL_ENV = "VERIFIER_ARCHIVE_URL";
export const ARCHIVE_ATTEMPTS = 3;
export const ARCHIVE_RETRY_MS = 1000;
export const ARCHIVE_TIMEOUT_MS = 10_000;
export const ARCHIVE_QUEUE_RETRY_MS = 30_000;

export type ArchiveOutcome =
  | { readonly status: "archived"; readonly proofHash: Hex }
  | { readonly status: "queued"; readonly proofHash: Hex; readonly reason: string }
  | { readonly status: "refused"; readonly proofHash: Hex; readonly reason: string }
  | { readonly status: "failed"; readonly proofHash: Hex; readonly reason: string };

export type OnSigned = (request: ResultRequest, result: CommitteeResult) => void;

export type Archiver = {
  readonly onSigned: OnSigned;
  readonly retryQueued: () => Promise<void>;
  readonly close: () => Promise<void>;
};

export type ArchiveClientDeps = {
  readonly url: string;
  readonly committee: Committee;
  readonly attempts: number;
  readonly retryMs: number;
  readonly timeoutMs: number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly onOutcome: (outcome: ArchiveOutcome) => void;
  readonly queue: UploadQueue;
};

export const readArchiveUrl = (env: Env): Result<string | undefined, EnvError> =>
  isEnvSet(env, ARCHIVE_URL_ENV) ? readHttpUrl(env, ARCHIVE_URL_ENV) : Result.ok(undefined);

type Attempt =
  | { readonly status: "stored" }
  | { readonly status: "refused"; readonly reason: string }
  | { readonly status: "retry"; readonly reason: string };

const isRetryStatus = (status: number): boolean => status === 429 || status >= 500;

const putUpload = async (
  deps: ArchiveClientDeps,
  closing: Closing,
  proofHash: Hex,
  upload: WireProofUpload,
): Promise<Attempt> =>
  (
    await Result.tryPromise(() =>
      fetch(`${deps.url.replace(/\/+$/, "")}/proof/${proofHash}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(upload),
        signal: AbortSignal.any([closing.signal(), AbortSignal.timeout(deps.timeoutMs)]),
      }),
    )
  ).match<Attempt>({
    ok: (response) => {
      void response.body?.cancel();
      if (response.ok) {
        return { status: "stored" };
      }
      const reason = `the archive answered with HTTP status ${response.status}`;
      return isRetryStatus(response.status)
        ? { status: "retry", reason }
        : { status: "refused", reason };
    },
    err: () => ({ status: "retry", reason: "the archive did not answer" }),
  });

type Sent =
  | { readonly status: "stored" }
  | { readonly status: "refused"; readonly reason: string }
  | { readonly status: "unavailable"; readonly reason: string };

const CLOSED_REASON = "the node closed before the archive stored the proof";

const nothing = (): void => undefined;

type Closing = {
  readonly isClosed: () => boolean;
  readonly signal: () => AbortSignal;
  readonly pause: (ms: number) => Promise<void>;
  readonly close: () => void;
};

const createClosing = (sleep: ArchiveClientDeps["sleep"]): Closing => {
  const controller = new AbortController();
  return {
    isClosed: () => controller.signal.aborted,
    signal: () => controller.signal,
    pause: async (ms) => {
      let onClose = nothing;
      const closed = new Promise<void>((done) => {
        onClose = done;
      });
      controller.signal.addEventListener("abort", onClose, { once: true });
      await Promise.race([sleep(ms), closed]);
      controller.signal.removeEventListener("abort", onClose);
    },
    close: () => {
      controller.abort();
    },
  };
};

const sendUpload = async (
  deps: ArchiveClientDeps,
  closing: Closing,
  queued: QueuedUpload,
  attempts: number,
): Promise<Sent> => {
  let reason = "no attempt was made";
  for (let attempt = 1; attempt <= attempts && !closing.isClosed(); attempt++) {
    const sent = await putUpload(deps, closing, queued.proofHash, queued.upload);
    if (sent.status !== "retry") {
      return sent;
    }
    reason = sent.reason;
    if (attempt < attempts) {
      await closing.pause(deps.retryMs * attempt);
    }
  }
  return { status: "unavailable", reason: closing.isClosed() ? CLOSED_REASON : reason };
};

const settle = async (
  deps: ArchiveClientDeps,
  queued: QueuedUpload,
  kept: boolean,
  sent: Sent,
): Promise<ArchiveOutcome> => {
  const { proofHash } = queued;
  switch (sent.status) {
    case "stored":
      await deps.queue.remove(proofHash);
      return { status: "archived", proofHash };
    case "refused":
      await deps.queue.remove(proofHash);
      return { status: "refused", proofHash, reason: sent.reason };
    case "unavailable":
      return kept
        ? { status: "queued", proofHash, reason: sent.reason }
        : { status: "failed", proofHash, reason: sent.reason };
    default: {
      const unreachable: never = sent;
      return unreachable;
    }
  }
};

const queuedUpload = (
  deps: ArchiveClientDeps,
  request: ResultRequest,
  result: CommitteeResult,
): QueuedUpload | undefined => {
  if (request.kind !== "transact") {
    return undefined;
  }
  return decodeVerifyRequest(request.input).match({
    ok: (decoded) => ({
      proofHash: result.fields.proofHash,
      upload: {
        proof: decoded.proof,
        result: encodePendingResult(toPendingResult(deps.committee, result)),
      },
    }),
    err: () => undefined,
  });
};

export const archiveSignedProofs = (deps: ArchiveClientDeps): Archiver => {
  const inFlight = new Set<Hex>();
  const work = new Set<Promise<void>>();
  const closing = createClosing(deps.sleep);

  const track = (start: () => Promise<void>): Promise<void> => {
    const task = start();
    work.add(task);
    void task.finally(() => work.delete(task));
    return task;
  };

  const upload = async (queued: QueuedUpload, kept: boolean, attempts: number) => {
    inFlight.add(queued.proofHash);
    const sent = await sendUpload(deps, closing, queued, attempts);
    const outcome = await settle(deps, queued, kept, sent);
    inFlight.delete(queued.proofHash);
    deps.onOutcome(outcome);
  };

  const archiveNew = async (queued: QueuedUpload): Promise<void> => {
    const kept = await deps.queue.add(queued);
    await upload(queued, kept.isOk(), deps.attempts);
  };

  const retryWaiting = async (): Promise<void> => {
    const listed = await deps.queue.list();
    const waiting = listed.unwrapOr([]).filter((queued) => !inFlight.has(queued.proofHash));
    for (const queued of waiting) {
      if (closing.isClosed()) {
        return;
      }
      await upload(queued, true, 1);
    }
  };

  const retryQueued = (): Promise<void> =>
    closing.isClosed() ? Promise.resolve() : track(retryWaiting);

  const close = async (): Promise<void> => {
    closing.close();
    await Promise.all(work);
  };

  return {
    onSigned: (request, result) => {
      const queued = queuedUpload(deps, request, result);
      if (queued !== undefined && !closing.isClosed()) {
        void track(() => archiveNew(queued));
      }
    },
    retryQueued,
    close,
  };
};

export const logArchiveOutcome = (outcome: ArchiveOutcome): void => {
  switch (outcome.status) {
    case "archived":
      console.info(`verifier: stored proof ${outcome.proofHash} in the archive`);
      return;
    case "queued":
      console.error(
        `verifier: the archive did not store proof ${outcome.proofHash} yet (${outcome.reason}). It tries again.`,
      );
      return;
    case "refused":
      console.error(`verifier: the archive refused proof ${outcome.proofHash}: ${outcome.reason}`);
      return;
    case "failed":
      console.error(
        `verifier: the archive did not store proof ${outcome.proofHash} and the node could not queue it: ${outcome.reason}`,
      );
      return;
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
};
