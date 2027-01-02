import type { Hex } from "viem";
import type { ProofStore } from "./store.ts";

export type CopyWrite =
  | { readonly copy: number; readonly status: "stored" }
  | { readonly copy: number; readonly status: "failed"; readonly message: string };

export const storeProof = (
  copies: ReadonlyArray<ProofStore>,
  proofHash: Hex,
  proof: Uint8Array,
): Promise<ReadonlyArray<CopyWrite>> =>
  Promise.all(
    copies.map(async (store, index): Promise<CopyWrite> => {
      const copy = index + 1;
      return (await store.put(proofHash, proof)).match<CopyWrite>({
        ok: () => ({ copy, status: "stored" }),
        err: (error) => ({ copy, status: "failed", message: error.message }),
      });
    }),
  );

export const allStored = (writes: ReadonlyArray<CopyWrite>): boolean =>
  writes.every((write) => write.status === "stored");
