import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { bytesToHex, keccak256 } from "viem";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { startRole } from "../src/index.ts";
import type { Env, RunningService } from "../src/index.ts";
import { putRequest, testProof, uploadBody } from "./archive-uploads.ts";
import { committeeEnvValue } from "./committee-keys.ts";

const SCRATCH = join(import.meta.dirname, "..", ".vitest", "archive-server");
const running: Array<RunningService> = [];
const folders: Array<string> = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()));
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true })));
});

const newFolder = async (): Promise<string> => {
  await mkdir(SCRATCH, { recursive: true });
  const folder = await mkdtemp(join(SCRATCH, "copy-"));
  folders.push(folder);
  return folder;
};

const startArchiveRole = async (env: Env): Promise<string> => {
  const started = await startRole({ ROLE: "archive", PORT: "0", ...env });
  if (started.isErr()) {
    return expect.fail(started.error.message);
  }
  running.push(started.value.service);
  return `http://127.0.0.1:${started.value.service.port}`;
};

describe("ROLE=archive", () => {
  it("takes a signed proof over HTTP and serves it from both copies", async () => {
    const copy2 = await newFolder();
    const url = await startArchiveRole({
      ARCHIVE_COMMITTEE_PUBLIC_KEYS: committeeEnvValue(),
      ARCHIVE_COPY_1_DIR: await newFolder(),
      ARCHIVE_COPY_2_DIR: copy2,
      ARCHIVE_COPY_2_PUBLIC_URL: "https://proofs.example",
    });
    const proof = testProof(31);
    const proofHash = keccak256(proof);

    const stored = await fetch(`${url}/proof/${proofHash}`, putRequest(uploadBody({ proof })));
    const copies = await Promise.all(
      [1, 2].map((copy) => fetch(`${url}/proof/${proofHash}?copy=${copy}`)),
    );
    const health = await fetch(`${url}/health`);

    expect(stored.status).toBe(200);
    for (const response of copies) {
      expect(keccak256(bytesToHex(new Uint8Array(await response.arrayBuffer())))).toBe(proofHash);
    }
    expect(await health.json()).toEqual({
      service: "archive",
      status: "ok",
      copies: [
        { copy: 1, kind: "directory", publicUrl: null },
        { copy: 2, kind: "directory", publicUrl: "https://proofs.example" },
      ],
    });
  });

  it("does not start without 2 copies", async () => {
    const started = await startRole({
      ROLE: "archive",
      PORT: "0",
      ARCHIVE_COMMITTEE_PUBLIC_KEYS: committeeEnvValue(),
      ARCHIVE_COPY_1_DIR: await newFolder(),
    });

    expect(started.isErr() && started.error.message).toBe(
      "archive: Set exactly one of ARCHIVE_COPY_2_DIR and ARCHIVE_COPY_2_S3_URL for archive copy 2.",
    );
  });
});
