import { Result, TaggedError } from "better-result";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Hex } from "viem";
import type { Committee } from "../verifier/config.ts";
import { readProof } from "./read-proof.ts";
import type { ProofStore } from "./store.ts";
import { PROOF_CACHE_CONTROL, PROOF_CONTENT_TYPE } from "./store.ts";
import { allStored, storeProof } from "./store-proof.ts";
import type { CopyWrite } from "./store-proof.ts";
import { BadUploadError, checkUpload } from "./upload.ts";
import type { ProofUpload, UploadError } from "./upload.ts";

export const PROOF_PATH = "/proof/:proofHash";
export const ARCHIVE_COPY_HEADER = "x-ghostbags-archive-copy";

export type ProofRouteDeps = {
  readonly copies: ReadonlyArray<ProofStore>;
  readonly committee: Committee;
  readonly maxProofBytes: number;
};

const PROOF_HASH_PATTERN = /^0x[0-9a-fA-F]{64}$/;

const parseProofHash = (value: string): Hex | undefined =>
  PROOF_HASH_PATTERN.test(value) ? `0x${value.slice(2).toLowerCase()}` : undefined;

const BAD_HASH_MESSAGE =
  "A proof hash is 0x and then 64 hex digits: the keccak256 of the proof bytes.";

const BAD_HASH = { error: "BadProofHash", message: BAD_HASH_MESSAGE };

export class BadProofHashError extends TaggedError("BadProofHashError")<{ message: string }> {}

type CopyChoice =
  | { readonly status: "any" }
  | { readonly status: "one"; readonly copy: number }
  | { readonly status: "bad" };

const COPY_PATTERN = /^[1-9][0-9]?$/;

const parseCopy = (value: string | undefined, copies: number): CopyChoice => {
  if (value === undefined) {
    return { status: "any" };
  }
  const copy = COPY_PATTERN.test(value) ? Number(value) : 0;
  return copy >= 1 && copy <= copies ? { status: "one", copy } : { status: "bad" };
};

const chosenCopy = (choice: CopyChoice): number | undefined =>
  choice.status === "one" ? choice.copy : undefined;

const badCopy = (copies: number) => ({
  error: "BadCopy",
  message: `The copy is a number from 1 to ${copies}.`,
});

export const UPLOAD_SIGNATURES_BYTES = 64 * 1024;

export const maxUploadBodyBytes = (maxProofBytes: number): number =>
  2 * maxProofBytes + UPLOAD_SIGNATURES_BYTES;

type Reply = { readonly status: ContentfulStatusCode; readonly body: unknown };

type PutError = BadProofHashError | UploadError;

const uploadRefusal = (error: Readonly<PutError>): Reply => {
  const body = (name: string) => ({ error: name, message: error.message });
  switch (error._tag) {
    case "BadProofHashError":
      return { status: 400, body: body("BadProofHash") };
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

const BAD_UPLOAD_BODY = new BadUploadError({ message: "The body is not valid JSON." });

const checkProofHash = (value: string): Result<Hex, BadProofHashError> => {
  const proofHash = parseProofHash(value);
  return proofHash === undefined
    ? Result.err(new BadProofHashError({ message: BAD_HASH_MESSAGE }))
    : Result.ok(proofHash);
};

type CheckedUpload = {
  readonly proofHash: Hex;
  readonly upload: ProofUpload;
};

const readUpload = (
  deps: ProofRouteDeps,
  value: string,
  readBody: () => Promise<Result<unknown, BadUploadError>>,
): Promise<Result<CheckedUpload, PutError>> =>
  Result.gen(async function* () {
    const proofHash = yield* checkProofHash(value);
    const body = yield* Result.await(readBody());
    const upload = yield* checkUpload(deps, proofHash, body);
    return Result.ok({ proofHash, upload });
  });

const handleUpload = async (
  deps: ProofRouteDeps,
  value: string,
  readBody: () => Promise<Result<unknown, BadUploadError>>,
): Promise<Reply> =>
  (await readUpload(deps, value, readBody)).match({
    ok: async ({ proofHash, upload }) =>
      storedReply(proofHash, await storeProof(deps.copies, proofHash, upload.proof)),
    err: (error) => Promise.resolve(uploadRefusal(error)),
  });

export const proofRoutes = (deps: ProofRouteDeps) =>
  new Hono()
    .get(PROOF_PATH, async (c) => {
      const proofHash = parseProofHash(c.req.param("proofHash"));
      if (proofHash === undefined) {
        return c.json(BAD_HASH, 400);
      }
      const choice = parseCopy(c.req.query("copy"), deps.copies.length);
      if (choice.status === "bad") {
        return c.json(badCopy(deps.copies.length), 400);
      }
      return (await readProof(deps.copies, proofHash, chosenCopy(choice))).match<Response>({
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
