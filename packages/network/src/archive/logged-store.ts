import type { Result } from "better-result";
import type { ProofStore, ProofStoreError } from "./store.ts";

export type LogLine = (line: string) => void;

const describeCause = (cause: unknown): string =>
  cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause);

export const loggedStore = (store: ProofStore, copy: number, log: LogLine): ProofStore => {
  const logged = <T>(result: Result<T, ProofStoreError>): Result<T, ProofStoreError> => {
    if (result.isErr()) {
      log(`archive: copy ${copy}: ${result.error.message} (${describeCause(result.error.cause)})`);
    }
    return result;
  };
  return {
    ...store,
    put: async (proofHash, proof) => logged(await store.put(proofHash, proof)),
    get: async (proofHash) => logged(await store.get(proofHash)),
  };
};
