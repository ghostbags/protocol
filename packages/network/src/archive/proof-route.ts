import { Result } from "better-result";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Hex } from "viem";
import type { Committee } from "../verifier/config.ts";
import { readProof } from "./read-proof.ts";
import type { ProofStore } from "./store.ts";
import { allStored, storeProof } from "./store-proof.ts";
import type { CopyWrite } from "./store-proof.ts";
import { checkUpload } from "./upload.ts";
import type { UploadError } from "./upload.ts";

export const PROOF_PATH = "/proof/:proofHash";
export const ARCHIVE_COPY_HEADER = "x-ghostbags-archive-copy";
export const PROOF_CACHE_CONTROL = "public, max-age=31536000, immutable";
export const PROOF_CONTENT_TYPE = "application/octet-stream";

export type ProofRouteDeps = {
  readonly copies: ReadonlyArray<ProofStore>;
  readonly committee: Committee;
  readonly maxProofBytes: number;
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

export const UPLOAD_SIGNATURES_BYTES = 64 * 1024;

export const maxUploadBodyBytes = (maxProofBytes: number): number =>
  2 * maxProofBytes + UPLOAD_SIGNATURES_BYTES;

type Reply = { readonly status: ContentfulStatusCode; readonly body: unknown };

const uploadRefusal = (error: Readonly<UploadError>): Reply => {
  const body = (name: string) => ({ error: name, message: error.message });
  switch (error._tag) {
    case "BadUploadError":
      return { status: 400, body: body("BadUpload") };
    case "UploadTooLargeError":
      return { status: 413, body: body("ProofTooLarge") };
    case "ProofHashMismatchError":
      return { status: 400, body: body("ProofHashMismatch") };
    case "NotTransactError":
      return { status: 422, body: body("NotTransact") };
    case "NotSignedByCommitteeError":
      return { status: 403, body: body("NotSignedByCommittee") };
    default: {
      const unreachable: never = error;
      return unreachable;
    }
  }
};

const storedReply = (proofHash: Hex, writes: ReadonlyArray<CopyWrite>): Reply =>
  allStored(writes)
    ? { status: 200, body: { proofHash, copies: writes } }
    : {
        status: 503,
        body: {
          error: "CopiesUnavailable",
          message: "The archive did not store the proof in every copy. Send it again later.",
          proofHash,
          copies: writes,
        },
      };

const BAD_UPLOAD_BODY: Reply = {
  status: 400,
  body: { error: "BadUpload", message: "The body is not valid JSON." },
};

const handleUpload = async (
  deps: ProofRouteDeps,
  value: string,
  readBody: () => Promise<Result<unknown, Reply>>,
): Promise<Reply> => {
  const proofHash = parseProofHash(value);
  if (proofHash === undefined) {
    return { status: 400, body: BAD_HASH };
  }
  const body = await readBody();
  if (body.isErr()) {
    return body.error;
  }
  const upload = checkUpload(deps, proofHash, body.value);
  if (upload.isErr()) {
    return uploadRefusal(upload.error);
  }
  return storedReply(proofHash, await storeProof(deps.copies, proofHash, upload.value.proof));
};

export const proofRoutes = (deps: ProofRouteDeps) =>
  new Hono()
    .get(PROOF_PATH, async (c) => {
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
    })
    .put(
      PROOF_PATH,
      bodyLimit({
        maxSize: maxUploadBodyBytes(deps.maxProofBytes),
        onError: (c) =>
          c.json(
            { error: "ProofTooLarge", message: "The body is larger than the archive takes." },
            413,
          ),
      }),
      async (c) => {
        const reply = await handleUpload(deps, c.req.param("proofHash"), () =>
          Result.tryPromise({ try: () => c.req.json(), catch: () => BAD_UPLOAD_BODY }),
        );
        return c.json(reply.body, reply.status);
      },
    );
