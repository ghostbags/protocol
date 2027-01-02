import { Result } from "better-result";
import { VerifierUnavailableError } from "../errors/verifier-unavailable-error.ts";
import type { ServiceTransport } from "../transports/types.ts";
import { getFromService } from "./get-from-service.ts";
import type { ServiceResponse } from "./get-from-service.ts";

const HTTP_OK = 200;
const DECIMAL = /^(0|[1-9][0-9]*)$/;

const unavailable = (cause: unknown): VerifierUnavailableError =>
  new VerifierUnavailableError({
    message: "No verifier node gave its Network fee. Try again later or use other verifier nodes.",
    cause,
  });

const feeOf = (response: ServiceResponse): Result<bigint, VerifierUnavailableError> => {
  const { body } = response;
  return response.status === HTTP_OK &&
    typeof body === "object" &&
    body !== null &&
    "networkFee" in body &&
    typeof body.networkFee === "string" &&
    DECIMAL.test(body.networkFee)
    ? Result.ok(BigInt(body.networkFee))
    : Result.err(unavailable(response));
};

export const networkFee = async (
  verifiers: ServiceTransport,
): Promise<Result<bigint, VerifierUnavailableError>> =>
  (await getFromService(verifiers, "/network-fee")).mapError(unavailable).andThen(feeOf);
