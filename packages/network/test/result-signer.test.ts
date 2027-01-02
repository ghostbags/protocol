import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { resultDigest } from "@ghostbags/crypto";
import { hexToBytes } from "viem";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { verify } from "xlayer-pqc/ml-dsa";
import {
  fileNonceStore,
  memoryNonceStore,
  nodeKeyFromSeed,
  openResultSigner,
} from "../src/index.ts";
import type { NonceStore, ResultSigner } from "../src/index.ts";
import { TEST_NODES } from "./committee-keys.ts";
import { resultFields } from "./result-fields.ts";

const [node] = TEST_NODES;
const key = nodeKeyFromSeed(hexToBytes(node.seed));

const SCRATCH = join(import.meta.dirname, "..", ".vitest", "signer");

const scratchDir = async (): Promise<string> => {
  await mkdir(SCRATCH, { recursive: true });
  return mkdtemp(join(SCRATCH, "signer-"));
};

afterAll(async () => {
  await rm(SCRATCH, { recursive: true, force: true });
});

const open = async (store: NonceStore = memoryNonceStore()): Promise<ResultSigner> => {
  const result = await openResultSigner({ nodeId: node.nodeId, key, store });
  return result.isOk() ? result.value : expect.fail(result.error.message);
};

const digestOf = (nonce: bigint, overrides: Parameters<typeof resultFields>[1] = {}) => {
  const digest = resultDigest(resultFields(nonce, overrides));
  return digest.isOk() ? digest.value : expect.fail(digest.error.message);
};

describe("openResultSigner", () => {
  it("signs the result digest with the node key", async () => {
    const signer = await open();
    const result = await signer.sign(resultFields(7n));
    if (result.isErr()) {
      return expect.fail(result.error.message);
    }
    const signed = result.value;
    expect(signed).toMatchObject({ nodeId: 1, nonce: 7n, digest: digestOf(7n) });
    expect(
      verify(hexToBytes(node.publicKey), hexToBytes(digestOf(7n)), hexToBytes(signed.signature)),
    ).toBe(true);
  });

  it("has no last nonce before it signs, and the signed nonce after", async () => {
    const signer = await open();
    expect(signer.lastNonce()).toBeUndefined();
    await signer.sign(resultFields(3n));
    expect(signer.lastNonce()).toBe(3n);
  });

  it("refuses a second, different result for a nonce that it has signed", async () => {
    const signer = await open();
    await signer.sign(resultFields(5n));
    const second = await signer.sign(resultFields(5n, { newRoot: `0x${"44".repeat(48)}` }));
    expect(second.isErr() && second.error).toMatchObject({
      _tag: "NonceAlreadySignedError",
      nonce: 5n,
      signedDigest: digestOf(5n),
    });
    expect(signer.lastNonce()).toBe(5n);
  });

  it("gives the same signature again for the same result and nonce", async () => {
    const signer = await open();
    const first = await signer.sign(resultFields(5n));
    const again = await signer.sign(resultFields(5n));
    expect(again.isOk() && again.value).toEqual(first.isOk() && first.value);
  });

  it("refuses a nonce below the last signed nonce", async () => {
    const signer = await open();
    await signer.sign(resultFields(5n));
    const older = await signer.sign(resultFields(4n));
    expect(older.isErr() && older.error).toMatchObject({
      _tag: "StaleNonceError",
      nonce: 4n,
      lastNonce: 5n,
    });
  });

  it("signs only one of two different results for one nonce that arrive at the same time", async () => {
    const signer = await open();
    const results = await Promise.all([
      signer.sign(resultFields(9n)),
      signer.sign(resultFields(9n, { proofHash: `0x${"55".repeat(32)}` })),
    ]);
    expect(results.filter((result) => result.isOk())).toHaveLength(1);
    expect(results.filter((result) => result.isErr())).toHaveLength(1);
  });

  it("returns the field error for a result that has no digest", async () => {
    const signer = await open();
    const result = await signer.sign(resultFields(1n, { oldRoot: "0x00" }));
    expect(result.isErr() && result.error).toMatchObject({
      _tag: "DigestFieldError",
      field: "oldRoot",
    });
    expect(signer.lastNonce()).toBeUndefined();
  });
});

describe("fileNonceStore", () => {
  it("keeps the signed nonce after a restart, so the node still refuses a different result", async () => {
    const file = join(await scratchDir(), "nonce.json");
    const first = await open(fileNonceStore(file));
    const signed = await first.sign(resultFields(12n));

    const restarted = await open(fileNonceStore(file));
    expect(restarted.lastNonce()).toBe(12n);
    const different = await restarted.sign(resultFields(12n, { publicData: "0x" }));
    expect(different.isErr() && different.error._tag).toBe("NonceAlreadySignedError");
    const same = await restarted.sign(resultFields(12n));
    expect(same.isOk() && same.value).toEqual(signed.isOk() && signed.value);
  });

  it("stores no secret key, only the nonce, the digest and the signature", async () => {
    const file = join(await scratchDir(), "nonce.json");
    const signer = await open(fileNonceStore(file));
    await signer.sign(resultFields(2n));
    const stored: unknown = JSON.parse(await readFile(file, "utf8"));
    const keys = typeof stored === "object" && stored !== null ? Object.keys(stored) : [];
    expect(keys.toSorted()).toEqual(["digest", "nonce", "signature"]);
  });

  it("starts with no last nonce when the file does not exist", async () => {
    const signer = await open(fileNonceStore(join(await scratchDir(), "missing.json")));
    expect(signer.lastNonce()).toBeUndefined();
  });

  it("does not start from a file that it cannot read", async () => {
    const file = join(await scratchDir(), "nonce.json");
    await writeFile(file, "{ not json");
    const result = await openResultSigner({ nodeId: 1, key, store: fileNonceStore(file) });
    expect(result.isErr() && result.error).toMatchObject({ _tag: "NonceStoreReadError", file });
  });

  it("does not sign when it cannot store the nonce", async () => {
    const dir = await scratchDir();
    const signer = await open(fileNonceStore(join(dir, "no-such-dir", "nonce.json")));
    const result = await signer.sign(resultFields(1n));
    expect(result.isErr() && result.error._tag).toBe("NonceStoreWriteError");
    expect(signer.lastNonce()).toBeUndefined();
  });
});
