import { concat, keccak256 } from "viem";
import type { Hex } from "viem";
import type { CommitteeSignature } from "./pool-call.ts";

export const ML_DSA_65_PRECOMPILE: Hex = "0x786C617965720000000000000000000000000100";

export const COMMITTEE_THRESHOLD = 2;

const PRECOMPILE_VALID = BigInt(1);

export const precompileInput = (signature: CommitteeSignature, digest: Hex): Hex =>
  concat([signature.publicKey, signature.signature, digest]);

export type SignatureObservation = {
  readonly signature: CommitteeSignature;
  readonly chainKeyHash: Hex;
  readonly precompileOutput: Hex;
};

export type CommitteeCheck = {
  readonly digest: Hex;
  readonly poolDigest: Hex;
  readonly signatures: ReadonlyArray<SignatureObservation>;
  readonly committeeVerifierAccepts: boolean;
  readonly landed: boolean;
};

export type SignatureReport = {
  readonly node: number;
  readonly keyHash: Hex;
  readonly keyMatches: boolean;
  readonly precompileValid: boolean;
};

export type CommitteeReport = {
  readonly digest: Hex;
  readonly digestMatchesPool: boolean;
  readonly signatures: ReadonlyArray<SignatureReport>;
  readonly validNodes: ReadonlyArray<number>;
  readonly nodesAscending: boolean;
  readonly accepted: boolean;
  readonly committeeVerifierAccepts: boolean;
  readonly landed: boolean;
  readonly agreesWithChain: boolean;
};

const isValidWord = (output: Hex): boolean =>
  output.length === 66 && BigInt(output) === PRECOMPILE_VALID;

const signatureReport = (observation: SignatureObservation): SignatureReport => {
  const keyHash = keccak256(observation.signature.publicKey);
  return {
    node: observation.signature.node,
    keyHash,
    keyMatches: keyHash.toLowerCase() === observation.chainKeyHash.toLowerCase(),
    precompileValid: isValidWord(observation.precompileOutput),
  };
};

const ascending = (nodes: ReadonlyArray<number>): boolean =>
  nodes.every((node, at) => at === 0 || node > (nodes[at - 1] ?? node));

export const committeeReport = (check: CommitteeCheck): CommitteeReport => {
  const signatures = check.signatures.map(signatureReport);
  const validNodes = signatures
    .filter((signature) => signature.keyMatches && signature.precompileValid)
    .map((signature) => signature.node);
  const nodesAscending = ascending(signatures.map((signature) => signature.node));
  const digestMatchesPool = check.digest.toLowerCase() === check.poolDigest.toLowerCase();
  const accepted =
    digestMatchesPool &&
    nodesAscending &&
    validNodes.length === signatures.length &&
    validNodes.length >= COMMITTEE_THRESHOLD;
  return {
    digest: check.digest,
    digestMatchesPool,
    signatures,
    validNodes,
    nodesAscending,
    accepted,
    committeeVerifierAccepts: check.committeeVerifierAccepts,
    landed: check.landed,
    agreesWithChain: accepted === check.committeeVerifierAccepts && (accepted || !check.landed),
  };
};
