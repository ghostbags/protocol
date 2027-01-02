import { COMMITTEE_SIZE } from "@ghostbags/crypto";
import { COMMITTEE_THRESHOLD } from "./committee-check.ts";
import type { CommitteeReport } from "./committee-check.ts";
import { proofAgreesWithChain } from "./reverify-proof.ts";
import type { ProofReport } from "./reverify-proof.ts";
import type { NotesReport } from "./recompute-notes.ts";

const yesNo = (value: boolean): string => (value ? "yes" : "no");

const okFail = (value: boolean): string => (value ? "OK" : "FAIL");

export const proofReportLines = (report: ProofReport, landed: boolean): ReadonlyArray<string> => [
  `action: ${report.action}`,
  `proof hash on chain: ${report.proofHash}`,
  `keccak256 of the proof: ${report.servedProofHash} ${okFail(report.proofHashMatches)}`,
  `memo hash from the memos, chain ID and Pool: ${report.memoHash} ${okFail(report.memoHashMatches)}`,
  `STARK proof with the on-chain statement: ${okFail(report.starkValid)}`,
  `re-verify: ${report.valid ? "VALID" : "INVALID"}`,
  `the Pool accepted this result: ${yesNo(landed)}`,
  `agrees with the chain: ${yesNo(proofAgreesWithChain(report, landed))}`,
];

export const committeeReportLines = (report: CommitteeReport): ReadonlyArray<string> => [
  `result digest: ${report.digest}`,
  `the Pool computes the same digest: ${okFail(report.digestMatchesPool)}`,
  ...report.signatures.map(
    (signature) =>
      `node ${signature.node}: key hash ${signature.keyHash} ${signature.keyMatches ? "is" : "is NOT"} the on-chain key of node ${signature.node}, ML-DSA-65 precompile ${okFail(signature.precompileValid)}`,
  ),
  `nodes in ascending order: ${okFail(report.nodesAscending)}`,
  `valid signatures: ${report.validNodes.length} (nodes ${report.validNodes.join(", ") || "none"}), threshold ${COMMITTEE_THRESHOLD} of ${COMMITTEE_SIZE}`,
  `committee signatures: ${report.accepted ? "VALID" : "INVALID"}`,
  `the CommitteeVerifier accepts them: ${yesNo(report.committeeVerifierAccepts)}`,
  `the Pool accepted this result: ${yesNo(report.landed)}`,
  `agrees with the chain: ${yesNo(report.agreesWithChain)}`,
];

export const notesReportLines = (report: NotesReport): ReadonlyArray<string> => [
  ...report.results.flatMap((result) => [
    `${result.transactionHash} (block ${result.blockNumber}): leaves ${result.firstLeafIndex}..${result.firstLeafIndex + BigInt(result.leafCount) - 1n} ${okFail(result.leafIndexMatches)}, new root ${okFail(result.rootMatches)}`,
    ...result.shields.map(
      (shield) =>
        `  shield ${shield.shieldId} at leaf ${shield.leafIndex}: commitment ${okFail(shield.matches)}, memo ${okFail(shield.memoMatches)}`,
    ),
    ...(result.otherLeaves > 0
      ? [`  ${result.otherLeaves} transact leaves: root only (their notes are private)`]
      : []),
    ...(result.shieldsCoverLeaves
      ? []
      : ["  FAIL: a commitShields result has leaves without a shield"]),
  ]),
  `notes: ${report.noteCount}`,
  `recomputed root: ${report.recomputedRoot}`,
  `currentRoot() on chain: ${report.currentRoot} ${okFail(report.currentRootMatches)}`,
  `recompute: ${report.valid ? "VALID" : "INVALID"}`,
  `agrees with the chain: ${yesNo(report.valid)}`,
];
