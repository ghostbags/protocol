import type { Hex } from "viem";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { PendingResult } from "../shared/pending-result.ts";

export type Refusal = {
  readonly status: ContentfulStatusCode;
  readonly error: string;
  readonly message: string;
};

export type ProofStatus =
  | { readonly status: "checking" }
  | { readonly status: "signed"; readonly result: PendingResult }
  | { readonly status: "landed"; readonly result: PendingResult }
  | { readonly status: "rejected"; readonly refusal: Refusal };

export type ProofStatuses = {
  readonly get: (proofHash: Hex) => ProofStatus | undefined;
  readonly begin: (proofHash: Hex) => boolean;
  readonly signed: (result: PendingResult) => void;
  readonly landed: (result: PendingResult) => void;
  readonly reject: (proofHash: Hex, refusal: Refusal) => void;
  readonly settled: (proofHash: Hex, timeoutMs: number) => Promise<ProofStatus | undefined>;
};

export const MAX_PROOF_STATUSES = 10_000;

const keyOf = (proofHash: Hex): string => proofHash.toLowerCase();

const isSettled = (status: ProofStatus | undefined): boolean =>
  status !== undefined && status.status !== "checking";

export const createProofStatuses = (capacity: number = MAX_PROOF_STATUSES): ProofStatuses => {
  const statuses = new Map<string, ProofStatus>();
  const waiters = new Map<string, ReadonlyArray<() => void>>();

  const set = (proofHash: Hex, status: ProofStatus): void => {
    const key = keyOf(proofHash);
    statuses.delete(key);
    statuses.set(key, status);
    const oldest = statuses.keys().next();
    if (statuses.size > capacity && oldest.done !== true) {
      statuses.delete(oldest.value);
    }
    if (isSettled(status)) {
      const waiting = waiters.get(key) ?? [];
      waiters.delete(key);
      waiting.forEach((wake) => wake());
    }
  };

  const get = (proofHash: Hex): ProofStatus | undefined => statuses.get(keyOf(proofHash));

  const wait = (proofHash: Hex, timeoutMs: number): Promise<void> =>
    new Promise((done) => {
      const key = keyOf(proofHash);
      const stopWaiting = (): void => {
        const others = (waiters.get(key) ?? []).filter((waiter) => waiter !== wake);
        if (others.length === 0) {
          waiters.delete(key);
        } else {
          waiters.set(key, others);
        }
        done();
      };
      const timer = setTimeout(stopWaiting, timeoutMs);
      const wake = (): void => {
        clearTimeout(timer);
        done();
      };
      waiters.set(key, [...(waiters.get(key) ?? []), wake]);
    });

  return {
    get,
    begin: (proofHash) => {
      const current = get(proofHash);
      if (current !== undefined && current.status !== "rejected") {
        return false;
      }
      set(proofHash, { status: "checking" });
      return true;
    },
    signed: (result) => {
      if (get(result.fields.proofHash)?.status !== "landed") {
        set(result.fields.proofHash, { status: "signed", result });
      }
    },
    landed: (result) => set(result.fields.proofHash, { status: "landed", result }),
    reject: (proofHash, refusal) => {
      if (get(proofHash)?.status === "checking") {
        set(proofHash, { status: "rejected", refusal });
      }
    },
    settled: async (proofHash, timeoutMs) => {
      if (!isSettled(get(proofHash))) {
        await wait(proofHash, timeoutMs);
      }
      return get(proofHash);
    },
  };
};
