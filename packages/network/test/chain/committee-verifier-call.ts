import { Result } from "better-result";
import type { Address } from "viem";
import { encodeFunctionData, parseAbi } from "viem";
import { encodeCommitteeSignatures } from "../../src/index.ts";
import type { ResultCall } from "../../src/index.ts";

const COMMITTEE_VERIFIER_VERIFY_ABI = parseAbi([
  "function verify(bytes32 digest, bytes signatures) view",
]);

export const committeeVerifierCall =
  (verifier: Address): ResultCall =>
  (result) =>
    Result.ok({
      to: verifier,
      data: encodeFunctionData({
        abi: COMMITTEE_VERIFIER_VERIFY_ABI,
        functionName: "verify",
        args: [result.digest, encodeCommitteeSignatures(result.signatures)],
      }),
    });
