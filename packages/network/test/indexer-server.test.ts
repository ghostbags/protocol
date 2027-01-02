import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { RunningIndexer } from "../src/index.ts";
import { startIndexer } from "../src/index.ts";

const SECRET = "secret-token-1234";

const EMPTY_TREE_ROOT =
  "0xd0768e2d25370274bf2518480072d47893002c0d002cf033ae957c3dcf6b1f4bc861c043f43afe759c881a1bd9874d3d";

const indexerEnv = (overrides: Readonly<Record<string, string>> = {}) => ({
  RPC_URL: `http://127.0.0.1:1/${SECRET}`,
  PORT: "0",
  INDEXER_DIRECTORY_ADDRESS: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  INDEXER_DIRECTORY_FROM_BLOCK: "1",
  INDEXER_POLL_MS: "10",
  ...overrides,
});

const running: Array<RunningIndexer> = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()));
  vi.restoreAllMocks();
});

const started = async (overrides: Readonly<Record<string, string>> = {}) => {
  const result = await startIndexer(indexerEnv(overrides));
  if (result.isErr()) {
    return expect.fail(result.error.message);
  }
  running.push(result.value);
  return result.value;
};

const captureErrors = (): ReadonlyArray<string> => {
  const lines: Array<string> = [];
  vi.spyOn(console, "error").mockImplementation((...parts: ReadonlyArray<unknown>) => {
    lines.push(parts.map(String).join(" "));
  });
  return lines;
};

describe("startIndexer", () => {
  it("serves the health route on the port from the environment", async () => {
    captureErrors();
    const service = await started();

    const response = await fetch(`http://127.0.0.1:${service.port}/health`);

    expect(await response.json()).toStrictEqual({
      service: "indexer",
      status: "ok",
      directoryBlock: null,
      poolBlock: null,
      notes: null,
    });
  });

  it("follows a Pool when it is set and starts from the root of the empty tree", async () => {
    captureErrors();
    const service = await started({
      INDEXER_POOL_ADDRESS: "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
      INDEXER_POOL_FROM_BLOCK: "1",
    });

    const health = await fetch(`http://127.0.0.1:${service.port}/health`);
    const notes = await fetch(`http://127.0.0.1:${service.port}/notes`);

    expect(await health.json()).toMatchObject({
      poolBlock: null,
      notes: { status: "synced", noteCount: 0, root: EMPTY_TREE_ROOT },
    });
    expect(await notes.json()).toStrictEqual({
      from: 0,
      noteCount: 0,
      root: EMPTY_TREE_ROOT,
      next: null,
      notes: [],
    });
  });

  it("reports chain read failures without the RPC URL and keeps serving", async () => {
    const errors = captureErrors();
    const service = await started();
    for (let attempt = 0; attempt < 500 && errors.length === 0; attempt++) {
      await sleep(10);
    }

    expect(errors.length).toBeGreaterThan(0);
    expect(errors.join("\n")).not.toContain(SECRET);
    expect(errors.join("\n")).not.toContain("127.0.0.1:1");
    expect((await fetch(`http://127.0.0.1:${service.port}/health`)).status).toBe(200);
  });

  it("does not start without its config", async () => {
    const result = await startIndexer({ ...indexerEnv(), INDEXER_DIRECTORY_ADDRESS: "" });

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "EnvVarMissingError",
      variable: "INDEXER_DIRECTORY_ADDRESS",
    });
  });

  it("returns a ListenError when the port is taken", async () => {
    captureErrors();
    const first = await started();

    const second = await startIndexer(indexerEnv({ PORT: String(first.port) }));

    expect(second.isErr() && second.error).toMatchObject({ _tag: "ListenError", port: first.port });
  });
});
