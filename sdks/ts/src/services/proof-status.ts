import { Result } from "better-result";
import type { Hex } from "viem";
import { VerifierUnavailableError } from "../errors/verifier-unavailable-error.ts";
import type { ServiceTransport } from "../transports/types.ts";
import { requestService } from "./get-from-service.ts";
import type { ServiceResponse } from "./get-from-service.ts";

export type ProofStatusReply =
  | { readonly status: "checking" }
  | { readonly status: "signed" | "landed"; readonly nonce: bigint }
  | { readonly status: "rejected"; readonly code: string; readonly message: string }
  | { readonly status: "unknown" };

const HTTP_OK = 200;
const HTTP_ACCEPTED = 202;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_MANY = 429;
const FIRST_CLIENT_ERROR = 400;
const FIRST_SERVER_ERROR = 500;
const VERIFY_TIMEOUT_MS = 30_000;
const STATUS_TIMEOUT_MS = 10_000;
const DECIMAL = /^(0|[1-9][0-9]*)$/;

const isDecimal = (value: unknown): value is string =>
  typeof value === "string" && DECIMAL.test(value);

const nonceOf = (body: object): bigint | undefined =>
  "result" in body &&
  typeof body.result === "object" &&
  body.result !== null &&
  "fields" in body.result &&
  typeof body.result.fields === "object" &&
  body.result.fields !== null &&
  "nonce" in body.result.fields &&
  isDecimal(body.result.fields.nonce)
    ? BigInt(body.result.fields.nonce)
    : undefined;

const refusalOf = (body: object): ProofStatusReply | undefined =>
  "error" in body && typeof body.error === "string"
    ? {
        status: "rejected",
        code: body.error,
        message: "message" in body && typeof body.message === "string" ? body.message : "",
      }
    : undefined;

const statusOf = (body: object): ProofStatusReply | undefined => {
  const status = "status" in body && typeof body.status === "string" ? body.status : "";
  switch (status) {
    case "checking":
      return { status };
    case "signed":
    case "landed": {
      const nonce = nonceOf(body);
      return nonce === undefined ? undefined : { status, nonce };
    }
    case "rejected":
      return refusalOf(body);
    default:
      return undefined;
  }
};

const isUnknownProof = (body: object): boolean => "error" in body && body.error === "UnknownProof";

const unavailable = (cause: unknown): VerifierUnavailableError =>
  new VerifierUnavailableError({
    message:
      "No verifier node took the proof or gave its status. The notes are not spent. Try again later or use other verifier nodes.",
    cause,
  });

const isAnswer = (status: number): boolean => status === HTTP_OK || status === HTTP_ACCEPTED;

const replyOf = (response: ServiceResponse): Result<ProofStatusReply, VerifierUnavailableError> => {
  const body = typeof response.body === "object" && response.body !== null ? response.body : {};
  if (response.status === HTTP_NOT_FOUND && isUnknownProof(body)) {
    return Result.ok({ status: "unknown" });
  }
  const reply = isAnswer(response.status)
    ? statusOf(body)
    : response.status >= FIRST_CLIENT_ERROR
      ? refusalOf(body)
      : undefined;
  return reply === undefined ? Result.err(unavailable(response)) : Result.ok(reply);
};

const tryNextNodeOn = (status: number): boolean =>
  status >= FIRST_SERVER_ERROR || status === HTTP_TOO_MANY || status === HTTP_NOT_FOUND;

export const postProof = async (
  verifiers: ServiceTransport,
  body: string,
): Promise<Result<ProofStatusReply, VerifierUnavailableError>> =>
  (
    await requestService(verifiers, {
      path: "/verify",
      method: "POST",
      body,
      timeoutMs: VERIFY_TIMEOUT_MS,
      tryNextOn: tryNextNodeOn,
    })
  )
    .mapError(unavailable)
    .andThen(replyOf);

export const getProofStatus = async (
  verifiers: ServiceTransport,
  proofHash: Hex,
): Promise<Result<ProofStatusReply, VerifierUnavailableError>> =>
  (
    await requestService(verifiers, {
      path: `/status/${proofHash}`,
      method: "GET",
      timeoutMs: STATUS_TIMEOUT_MS,
      tryNextOn: (status) => status >= FIRST_SERVER_ERROR,
    })
  )
    .mapError(unavailable)
    .andThen(replyOf);
