import { readFile } from "node:fs/promises";
import { Result, TaggedError } from "better-result";
import { hexToBytes, isHex } from "viem";
import type { Hex } from "viem";

export type ProofSource =
  | { readonly kind: "archive"; readonly url: string }
  | { readonly kind: "file"; readonly path: string };

export class ProofNotReadError extends TaggedError("ProofNotReadError")<{
  source: string;
  message: string;
  cause: unknown;
}> {}

const archiveProofUrl = (archive: string, proofHash: Hex): string =>
  `${archive.replace(/\/+$/, "")}/proof/${proofHash.toLowerCase()}`;

const notRead = (url: string, proofHash: Hex, cause: unknown): ProofNotReadError =>
  new ProofNotReadError({
    source: url,
    message: `Cannot get the proof ${proofHash} from ${url}.`,
    cause,
  });

const fetchArchiveProof = (
  archive: string,
  proofHash: Hex,
): Promise<Result<Uint8Array, ProofNotReadError>> => {
  const url = archiveProofUrl(archive, proofHash);
  return Result.gen(async function* () {
    const response = yield* Result.await(
      Result.tryPromise({
        try: () => fetch(url),
        catch: (cause) => notRead(url, proofHash, cause),
      }),
    );
    if (!response.ok) {
      return Result.err(notRead(url, proofHash, `The archive answered HTTP ${response.status}.`));
    }
    const body = yield* Result.await(
      Result.tryPromise({
        try: () => response.arrayBuffer(),
        catch: (cause) => notRead(url, proofHash, cause),
      }),
    );
    return Result.ok(new Uint8Array(body));
  });
};

const proofBytes = (content: Uint8Array): Uint8Array => {
  const text =
    new TextDecoder().decode(content.subarray(0, 2)) === "0x"
      ? new TextDecoder().decode(content).trim()
      : "";
  return isHex(text, { strict: true }) && text.length > 2 ? hexToBytes(text) : content;
};

const readProofFile = (path: string): Promise<Result<Uint8Array, ProofNotReadError>> =>
  Result.tryPromise({
    try: async () => proofBytes(new Uint8Array(await readFile(path))),
    catch: (cause) =>
      new ProofNotReadError({
        source: path,
        message: `Cannot read the proof file ${path}.`,
        cause,
      }),
  });

export const readProof = (
  source: ProofSource,
  proofHash: Hex,
): Promise<Result<Uint8Array, ProofNotReadError>> => {
  switch (source.kind) {
    case "archive":
      return fetchArchiveProof(source.url, proofHash);
    case "file":
      return readProofFile(source.path);
    default: {
      const unknown: never = source;
      return unknown;
    }
  }
};
