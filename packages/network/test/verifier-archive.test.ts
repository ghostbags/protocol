import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { bytesToHex, keccak256 } from "viem";
import { Hono } from "hono";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import {
  ARCHIVE_RETRY_MS,
  decodePendingResult,
  loadCryptoLibrary,
  serveApp,
  startRole,
} from "../src/index.ts";
import type { RunningService, PrivateSendRequest } from "../src/index.ts";
import { committeeEnvValue } from "./committee-keys.ts";
import { stopped } from "./committee-nodes.ts";
import { fakeTransactChain, makePrivateSends, NETWORK_FEE } from "./private-sends.ts";
import type { PrivateSends } from "./private-sends.ts";
import { postVerify, startVerifyCommittee, stopNodes } from "./verify-nodes.ts";

const SCRATCH = join(import.meta.dirname, "..", ".vitest", "verifier-archive");
const running: Array<RunningService> = [];
const folders: Array<string> = [];

let sends: PrivateSends = { tree: { size: 0, levels: [] }, leaves: [], root: "0x", requests: [] };

beforeAll(async () => {
  (await loadCryptoLibrary()).unwrap();
  sends = makePrivateSends([NETWORK_FEE, NETWORK_FEE]);
}, 60_000);

afterEach(async () => {
  await stopNodes();
  await Promise.all(running.splice(0).map((service) => service.close()));
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true })));
});

const send = (at: number): PrivateSendRequest =>
  sends.requests[at] ?? expect.fail(`No send ${at}.`);

const newFolder = async (): Promise<string> => {
  await mkdir(SCRATCH, { recursive: true });
  const folder = await mkdtemp(join(SCRATCH, "copy-"));
  folders.push(folder);
  return folder;
};

const startArchive = async (): Promise<string> => {
  const started = await startRole({
    ROLE: "archive",
    PORT: "0",
    ARCHIVE_COMMITTEE_PUBLIC_KEYS: committeeEnvValue(),
    ARCHIVE_COPY_1_DIR: await newFolder(),
    ARCHIVE_COPY_2_DIR: await newFolder(),
  });
  if (started.isErr()) {
    return expect.fail(started.error.message);
  }
  running.push(started.value.service);
  return `http://127.0.0.1:${started.value.service.port}`;
};

const signedProofHash = (body: unknown) => {
  const result =
    typeof body === "object" && body !== null && "result" in body ? body.result : undefined;
  return decodePendingResult(result).match({
    ok: (pending) => pending.fields.proofHash,
    err: (error) => expect.fail(error.message),
  });
};

const servedCopy = async (url: string, copy: number, attempts = 50): Promise<Uint8Array> => {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const response = await fetch(url.replace("{copy}", String(copy)));
    if (response.status === 200) {
      return new Uint8Array(await response.arrayBuffer());
    }
    await response.body?.cancel();
    await sleep(100);
  }
  return expect.fail(`Copy ${copy} never served the proof.`);
};

type DownArchive = { readonly url: string; readonly puts: () => number };

const archiveThatIsDown = async (): Promise<DownArchive> => {
  let puts = 0;
  const app = new Hono().put("/proof/:proofHash", (c) => {
    puts += 1;
    return c.json({}, 503);
  });
  const served = await serveApp(app, { hostname: "127.0.0.1", port: 0 });
  if (served.isErr()) {
    return expect.fail(served.error.message);
  }
  running.push(served.value);
  return { url: `http://127.0.0.1:${served.value.port}`, puts: () => puts };
};

describe("a Leader with an archive", () => {
  it("stores each signed proof in both archive copies, under the proof hash that it signed", async () => {
    const archiveUrl = await startArchive();
    const committee = await startVerifyCommittee(fakeTransactChain(sends), {
      VERIFIER_ARCHIVE_URL: archiveUrl,
    });

    const reply = await postVerify(committee.urls[0], send(0));
    const proofHash = signedProofHash(reply.body);
    const proofUrl = `${archiveUrl}/proof/${proofHash}?copy={copy}`;
    const copies = [await servedCopy(proofUrl, 1), await servedCopy(proofUrl, 2)];

    expect(reply.status).toBe(200);
    expect(proofHash).toBe(keccak256(send(0).proof));
    for (const proof of copies) {
      expect(bytesToHex(proof)).toBe(send(0).proof);
      expect(keccak256(proof)).toBe(proofHash);
    }
  }, 60_000);

  it("sends nothing to the archive after the Leader closes", async () => {
    const archive = await archiveThatIsDown();
    const committee = await startVerifyCommittee(fakeTransactChain(sends), {
      VERIFIER_ARCHIVE_URL: archive.url,
    });

    const reply = await postVerify(committee.urls[0], send(0));
    await vi.waitFor(() => {
      expect(archive.puts()).toBeGreaterThan(0);
    });
    await stopNodes();
    const putsAtClose = archive.puts();
    await sleep(ARCHIVE_RETRY_MS * 1.5);

    expect(reply.status).toBe(200);
    expect(archive.puts()).toBe(putsAtClose);
  }, 60_000);

  it("still signs a proof when the archive does not answer", async () => {
    const committee = await startVerifyCommittee(fakeTransactChain(sends), {
      VERIFIER_ARCHIVE_URL: await stopped(),
    });

    const reply = await postVerify(committee.urls[0], send(0));

    expect(reply.status).toBe(200);
    expect(signedProofHash(reply.body)).toBe(keccak256(send(0).proof));
  }, 60_000);
});
