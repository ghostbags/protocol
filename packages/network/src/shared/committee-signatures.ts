import type { Hex } from "viem";
import { encodeAbiParameters } from "viem";

export type CommitteeSignatureEntry = {
  readonly nodeId: number;
  readonly publicKey: Hex;
  readonly signature: Hex;
};

export const COMMITTEE_SIGNATURES_ABI = [
  {
    type: "tuple[]",
    components: [
      { name: "node", type: "uint8" },
      { name: "publicKey", type: "bytes" },
      { name: "signature", type: "bytes" },
    ],
  },
] as const;

export const encodeCommitteeSignatures = (entries: ReadonlyArray<CommitteeSignatureEntry>): Hex =>
  encodeAbiParameters(COMMITTEE_SIGNATURES_ABI, [
    entries.map((entry) => ({
      node: entry.nodeId,
      publicKey: entry.publicKey,
      signature: entry.signature,
    })),
  ]);
