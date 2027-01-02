import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Result } from "better-result";
import type { Hex } from "viem";
import type { ProofStore } from "./store.ts";
import { proofKey, storeError } from "./store.ts";

const isMissingFile = (cause: unknown): boolean =>
  typeof cause === "object" && cause !== null && "code" in cause && cause.code === "ENOENT";

export const directoryStore = (directory: string): ProofStore => {
  const place = { kind: "directory", location: directory } as const;
  const fileOf = (proofHash: Hex): string => join(directory, proofKey(proofHash));

  const put: ProofStore["put"] = (proofHash, proof) => {
    const file = fileOf(proofHash);
    const next = `${file}.${randomUUID()}.next`;
    return Result.tryPromise({
      try: async () => {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(next, proof, { flush: true });
        await rename(next, file);
      },
      catch: (cause) => storeError(place, "write", cause),
    });
  };

  const get: ProofStore["get"] = async (proofHash) =>
    (
      await Result.tryPromise({
        try: async () => new Uint8Array(await readFile(fileOf(proofHash))),
        catch: (cause) => cause,
      })
    ).match({
      ok: (proof): Result<Uint8Array | undefined, ReturnType<typeof storeError>> =>
        Result.ok(proof),
      err: (cause) =>
        isMissingFile(cause) ? Result.ok(undefined) : Result.err(storeError(place, "read", cause)),
    });

  return { ...place, put, get };
};
