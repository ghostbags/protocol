import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  encodeTransactData,
  parseTransferProofVectors,
  parseUnshieldProofVectors,
  privateSendData,
  proveTransfer,
  proveUnshieldWitness,
} from "@ghostbags/crypto";
import type { TransferProofVector, UnshieldProofVector } from "@ghostbags/crypto";
import { initSync } from "@orbinum/crypto";
import { encodeAbiParameters, hexToBytes } from "viem";
import type { Hex } from "viem";
import type { PoolCall } from "../src/index.ts";

export const TOKEN: Hex = "0x5eed00000000000000000000000000000000b001";

export const loadLibrary = (): void => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
};

export const readTransferVectors = (): ReadonlyArray<TransferProofVector> =>
  parseTransferProofVectors(
    readFileSync(new URL("../../../vectors/transfer-proofs.json", import.meta.url), "utf8"),
  ).unwrapOr([]);

export const proofOf = (vector: TransferProofVector): Uint8Array =>
  proveTransfer(vector.witness, hexToBytes(vector.entropy)).match({
    ok: (proof) => proof.proof,
    err: () => new Uint8Array(),
  });

export const publicDataOf = (vector: TransferProofVector): Hex =>
  privateSendData({ statement: vector.statement, token: TOKEN, memos: vector.memos })
    .andThen(encodeTransactData)
    .unwrapOr("0x");

export const transactCall = (vector: TransferProofVector, publicData: Hex): PoolCall => ({
  kind: "transact",
  result: {
    proofHash: vector.proofHash,
    publicData,
    oldRoot: `0x${vector.statement.roots[0] ?? ""}`,
    newRoot: `0x${vector.statement.roots[0] ?? ""}`,
    nonce: 0n,
  },
  signatures: [],
  encodedSignatures: "0x",
});

export const withAction = (publicData: Hex, action: number): Hex =>
  `${encodeAbiParameters([{ type: "uint8" }], [action])}${publicData.slice(66)}`;

export const readUnshieldVectors = (): ReadonlyArray<UnshieldProofVector> =>
  parseUnshieldProofVectors(
    readFileSync(new URL("../../../vectors/unshield-proofs.json", import.meta.url), "utf8"),
  ).unwrapOr([]);

export const unshieldProofOf = (vector: UnshieldProofVector): Uint8Array =>
  proveUnshieldWitness(vector.witness, hexToBytes(vector.entropy)).match({
    ok: (proof) => proof.proof,
    err: () => new Uint8Array(),
  });

export const unshieldCall = (vector: UnshieldProofVector): PoolCall => ({
  kind: "transact",
  result: {
    proofHash: vector.proofHash,
    publicData: vector.publicData,
    oldRoot: `0x${vector.statement.root}`,
    newRoot: `0x${vector.statement.root}`,
    nonce: 0n,
  },
  signatures: [],
  encodedSignatures: "0x",
});
