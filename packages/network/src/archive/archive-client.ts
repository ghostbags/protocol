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

export const ARCHIVE_URL_ENV = "VERIFIER_ARCHIVE_URL";
export const ARCHIVE_ATTEMPTS = 3;
export const ARCHIVE_RETRY_MS = 1000;
export const ARCHIVE_TIMEOUT_MS = 10_000;

export type ArchiveOutcome =
  | { readonly status: "archived"; readonly proofHash: Hex }
  | { readonly status: "failed"; readonly proofHash: Hex; readonly reason: string };

export type OnSigned = (request: ResultRequest, result: CommitteeResult) => void;

export type ArchiveClientDeps = {
  readonly url: string;
  readonly committee: Committee;
  readonly attempts: number;
  readonly retryMs: number;
  readonly timeoutMs: number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly onOutcome: (outcome: ArchiveOutcome) => void;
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
  proofHash: Hex,
  upload: WireProofUpload,
): Promise<Attempt> =>
  (
    await Result.tryPromise(() =>
      fetch(`${deps.url.replace(/\/+$/, "")}/proof/${proofHash}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(upload),
        signal: AbortSignal.timeout(deps.timeoutMs),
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

const sendUpload = async (
  deps: ArchiveClientDeps,
  proofHash: Hex,
  upload: WireProofUpload,
): Promise<ArchiveOutcome> => {
  let reason = "no attempt was made";
  for (let attempt = 1; attempt <= deps.attempts; attempt++) {
    const sent = await putUpload(deps, proofHash, upload);
    if (sent.status === "stored") {
      return { status: "archived", proofHash };
    }
    reason = sent.reason;
    if (sent.status === "refused") {
      break;
    }
    if (attempt < deps.attempts) {
      await deps.sleep(deps.retryMs * attempt);
    }
  }
  return { status: "failed", proofHash, reason };
};

export const archiveSignedProofs =
  (deps: ArchiveClientDeps): OnSigned =>
  (request, result) => {
    if (request.kind !== "transact") {
      return;
    }
    const decoded = decodeVerifyRequest(request.input);
    if (decoded.isErr()) {
      return;
    }
    const upload: WireProofUpload = {
      proof: decoded.value.proof,
      result: encodePendingResult(toPendingResult(deps.committee, result)),
    };
    void sendUpload(deps, result.fields.proofHash, upload).then(deps.onOutcome);
  };

export const logArchiveOutcome = (outcome: ArchiveOutcome): void => {
  switch (outcome.status) {
    case "archived":
      console.info(`verifier: stored proof ${outcome.proofHash} in the archive`);
      return;
    case "failed":
      console.error(
        `verifier: the archive did not store proof ${outcome.proofHash}: ${outcome.reason}`,
      );
      return;
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
};
