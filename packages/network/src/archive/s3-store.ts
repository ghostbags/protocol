import { AwsClient } from "aws4fetch";
import { Result } from "better-result";
import type { Hex } from "viem";
import type { ProofStore } from "./store.ts";
import { PROOF_CACHE_CONTROL, PROOF_CONTENT_TYPE, proofKey, storeError } from "./store.ts";

export type S3StoreConfig = {
  readonly url: string;
  readonly region: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly timeoutMs: number;
};

export const S3_RETRIES = 2;
export const PROOF_OBJECT_HEADERS = {
  "content-type": PROOF_CONTENT_TYPE,
  "cache-control": PROOF_CACHE_CONTROL,
} as const;

const NOT_FOUND = 404;

const statusError = (response: Readonly<Pick<Response, "status">>): string =>
  `The S3 endpoint answered with HTTP status ${response.status}.`;

export const s3Store = (config: S3StoreConfig): ProofStore => {
  const base = config.url.replace(/\/+$/, "");
  const place = { kind: "s3", location: base } as const;
  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: "s3",
    region: config.region,
    retries: S3_RETRIES,
  });
  const objectUrl = (proofHash: Hex): string => `${base}/${proofKey(proofHash)}`;

  const put: ProofStore["put"] = async (proofHash, proof) =>
    (
      await Result.tryPromise({
        try: () =>
          client.fetch(objectUrl(proofHash), {
            method: "PUT",
            headers: PROOF_OBJECT_HEADERS,
            body: new Uint8Array(proof),
            signal: AbortSignal.timeout(config.timeoutMs),
          }),
        catch: (cause) => storeError(place, "write", cause),
      })
    ).andThen((response) =>
      response.ok ? Result.ok() : Result.err(storeError(place, "write", statusError(response))),
    );

  const get: ProofStore["get"] = (proofHash) =>
    Result.tryPromise({
      try: async () => {
        const response = await client.fetch(objectUrl(proofHash), {
          signal: AbortSignal.timeout(config.timeoutMs),
        });
        if (response.ok) {
          return new Uint8Array(await response.arrayBuffer());
        }
        await response.body?.cancel();
        return response.status === NOT_FOUND
          ? undefined
          : Promise.reject(new Error(statusError(response)));
      },
      catch: (cause) => storeError(place, "read", cause),
    });

  return { ...place, put, get };
};
