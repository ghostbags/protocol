import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { RunningService } from "../src/index.ts";
import { startVerifier } from "../src/index.ts";
import { TEST_NODES, verifierEnv } from "./committee-keys.ts";

const [leader, , node] = TEST_NODES;

const SCRATCH = join(import.meta.dirname, "..", ".vitest", "server");

const nonceFile = async (): Promise<string> => {
  await mkdir(SCRATCH, { recursive: true });
  return join(await mkdtemp(join(SCRATCH, "node-")), "nonce.json");
};

const running: Array<RunningService> = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()));
  vi.restoreAllMocks();
});

afterAll(async () => {
  await rm(SCRATCH, { recursive: true, force: true });
});

const start = async (overrides: Readonly<Record<string, string>> = {}) => {
  const result = await startVerifier(
    verifierEnv(node, { PORT: "0", VERIFIER_NONCE_FILE: await nonceFile(), ...overrides }),
  );
  if (result.isOk()) {
    running.push(result.value);
  }
  return result;
};

const started = async (): Promise<RunningService> => {
  const result = await start();
  return result.isOk() ? result.value : expect.fail(result.error.message);
};

const captureOutput = (): ReadonlyArray<string> => {
  const lines: Array<string> = [];
  const keep = (...parts: ReadonlyArray<unknown>) => {
    lines.push(parts.map(String).join(" "));
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(keep);
  vi.spyOn(process.stderr, "write").mockImplementation(keep);
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation(keep);
  }
  return lines;
};

describe("startVerifier", () => {
  it("serves the health route on the port from the environment", async () => {
    const service = await started();
    const response = await fetch(`http://127.0.0.1:${service.port}/health`);
    expect(await response.json()).toEqual({
      service: "verifier",
      status: "ok",
      nodeId: 3,
      lastNonce: null,
    });
  });

  it("writes no client IP to the output", async () => {
    const output = captureOutput();
    const service = await started();
    const clientIp = "203.0.113.77";
    await fetch(`http://127.0.0.1:${service.port}/health`, {
      headers: { "x-forwarded-for": clientIp, "x-real-ip": clientIp },
    });
    await fetch(`http://127.0.0.1:${service.port}/no-such-route`, {
      headers: { "x-forwarded-for": clientIp },
    });
    const text = output.join("\n");
    expect(text).not.toContain(clientIp);
    expect(text).not.toContain("127.0.0.1");
  });

  it("warns at start when the Leader has no archive URL", async () => {
    const output = captureOutput();
    const result = await startVerifier(
      verifierEnv(leader, { PORT: "0", VERIFIER_NONCE_FILE: await nonceFile() }),
    );
    if (result.isOk()) {
      running.push(result.value);
    }
    expect(result.isOk()).toBe(true);
    expect(output.join("\n")).toContain("VERIFIER_ARCHIVE_URL is not set");
  });

  it("does not warn about the archive on a co-signer", async () => {
    const output = captureOutput();
    await started();
    expect(output.join("\n")).not.toContain("VERIFIER_ARCHIVE_URL");
  });

  it("does not start with a bad config", async () => {
    const result = await start({ VERIFIER_NODE_ID: "1" });
    expect(result.isErr() && result.error._tag).toBe("NodeKeyNotInCommitteeError");
  });

  it("does not start when the port is in use", async () => {
    const first = await started();
    const second = await start({ PORT: String(first.port) });
    expect(second.isErr() && second.error).toMatchObject({
      _tag: "ListenError",
      port: first.port,
    });
  });

  it("does not start when the file of the unlanded result is bad", async () => {
    const file = await nonceFile();
    await writeFile(`${file}.unlanded`, "{}\n");
    const result = await start({ VERIFIER_NONCE_FILE: file });
    expect(result.isErr() && result.error._tag).toBe("UnlandedStoreReadError");
  });
});
