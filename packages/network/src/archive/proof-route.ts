import { Hono } from "hono";
import type { Hex } from "viem";
import { readProof } from "./read-proof.ts";
import type { ProofStore } from "./store.ts";

export const PROOF_PATH = "/proof/:proofHash";
export const ARCHIVE_COPY_HEADER = "x-ghostbags-archive-copy";
export const PROOF_CACHE_CONTROL = "public, max-age=31536000, immutable";
export const PROOF_CONTENT_TYPE = "application/octet-stream";

export type ProofRouteDeps = {
  readonly copies: ReadonlyArray<ProofStore>;
};

const PROOF_HASH_PATTERN = /^0x[0-9a-fA-F]{64}$/;

const parseProofHash = (value: string): Hex | undefined =>
  PROOF_HASH_PATTERN.test(value) ? `0x${value.slice(2).toLowerCase()}` : undefined;

const BAD_HASH = {
  error: "BadProofHash",
  message: "A proof hash is 0x and then 64 hex digits: the keccak256 of the proof bytes.",
};

type CopyChoice = { readonly valid: true; readonly copy?: number } | { readonly valid: false };

const COPY_PATTERN = /^[1-9][0-9]?$/;

const parseCopy = (value: string | undefined, copies: number): CopyChoice => {
  if (value === undefined) {
    return { valid: true };
  }
  const copy = COPY_PATTERN.test(value) ? Number(value) : 0;
  return copy >= 1 && copy <= copies ? { valid: true, copy } : { valid: false };
};

const badCopy = (copies: number) => ({
  error: "BadCopy",
  message: `The copy is a number from 1 to ${copies}.`,
});

export const proofRoutes = (deps: ProofRouteDeps) =>
  new Hono().get(PROOF_PATH, async (c) => {
    const proofHash = parseProofHash(c.req.param("proofHash"));
    if (proofHash === undefined) {
      return c.json(BAD_HASH, 400);
    }
    const choice = parseCopy(c.req.query("copy"), deps.copies.length);
    if (!choice.valid) {
      return c.json(badCopy(deps.copies.length), 400);
    }
    return (await readProof(deps.copies, proofHash, choice.copy)).match<Response>({
      ok: ({ copy, proof }) =>
        c.body(new Uint8Array(proof), 200, {
          "content-type": PROOF_CONTENT_TYPE,
          "cache-control": PROOF_CACHE_CONTROL,
          [ARCHIVE_COPY_HEADER]: String(copy),
        }),
      err: (error) =>
        error.match({
          ProofNotFoundError: ({ message }) => c.json({ error: "ProofNotFound", message }, 404),
          CopiesUnavailableError: ({ message }) =>
            c.json({ error: "CopiesUnavailable", message }, 503),
        }),
    });
  });
