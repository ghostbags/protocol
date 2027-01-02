import type { ProofChain, ResultKind, SignedResultFields } from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import { decodeAbiParameters, decodeFunctionData, parseAbi } from "viem";
import type { Hex } from "viem";

export const POOL_RESULT_ABI = parseAbi([
  "struct SignedResult { bytes32 proofHash; bytes publicData; bytes oldRoot; bytes newRoot; uint256 nonce; }",
  "function commitShields(SignedResult result, bytes signatures)",
  "function transact(SignedResult result, bytes signatures)",
  "function resultDigest(uint8 kind, SignedResult result) view returns (bytes32)",
]);

const COMMITTEE_SIGNATURES_ABI = [
  {
    type: "tuple[]",
    components: [
      { name: "node", type: "uint8" },
      { name: "publicKey", type: "bytes" },
      { name: "signature", type: "bytes" },
    ],
  },
] as const;

export type SignedResult = {
  readonly proofHash: Hex;
  readonly publicData: Hex;
  readonly oldRoot: Hex;
  readonly newRoot: Hex;
  readonly nonce: bigint;
};

export type CommitteeSignature = {
  readonly node: number;
  readonly publicKey: Hex;
  readonly signature: Hex;
};

export type PoolCall = {
  readonly kind: ResultKind;
  readonly result: SignedResult;
  readonly signatures: ReadonlyArray<CommitteeSignature>;
  readonly encodedSignatures: Hex;
};

export class NotAPoolResultCallError extends TaggedError("NotAPoolResultCallError")<{
  message: string;
  cause: unknown;
}> {}

const notAPoolCall = (cause: unknown): NotAPoolResultCallError =>
  new NotAPoolResultCallError({
    message:
      "The transaction input is not a Pool transact or commitShields call with a signed result and Committee signatures.",
    cause,
  });

const decodeSignatures = (
  encoded: Hex,
): Result<ReadonlyArray<CommitteeSignature>, NotAPoolResultCallError> =>
  Result.try({
    try: () => decodeAbiParameters(COMMITTEE_SIGNATURES_ABI, encoded)[0],
    catch: notAPoolCall,
  });

const decodeCall = (input: Hex) =>
  Result.try({
    try: () => decodeFunctionData({ abi: POOL_RESULT_ABI, data: input }),
    catch: notAPoolCall,
  }).andThen((decoded) => {
    switch (decoded.functionName) {
      case "transact":
      case "commitShields":
        return Result.ok({
          kind: decoded.functionName,
          result: decoded.args[0],
          encodedSignatures: decoded.args[1],
        });
      case "resultDigest":
        return Result.err(notAPoolCall("resultDigest is a read, not a result call."));
      default: {
        const unknown: never = decoded;
        return Result.err(notAPoolCall(unknown));
      }
    }
  });

export const decodePoolCall = (input: Hex): Result<PoolCall, NotAPoolResultCallError> =>
  decodeCall(input).andThen((call) =>
    decodeSignatures(call.encodedSignatures).map((signatures) => ({ ...call, signatures })),
  );

export const signedResultFields = (chain: ProofChain, call: PoolCall): SignedResultFields => ({
  chainId: chain.chainId,
  pool: chain.pool,
  kind: call.kind,
  ...call.result,
});
