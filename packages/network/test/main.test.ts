import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vite-plus/test";
import { TEST_NODES, verifierEnv } from "./committee-keys.ts";

const MAIN = join(import.meta.dirname, "..", "src", "main.ts");
const SCRATCH = join(import.meta.dirname, "..", ".vitest", "main");

type Run = {
  readonly child: ChildProcess;
  readonly stdout: () => string;
  readonly stderr: () => string;
  readonly exited: Promise<number | null>;
};

const runs: Array<Run> = [];

afterEach(() => {
  for (const run of runs.splice(0)) {
    run.child.kill("SIGKILL");
  }
});

afterAll(async () => {
  await rm(SCRATCH, { recursive: true, force: true });
});

const runMain = (env: Readonly<Record<string, string | undefined>>): Run => {
  const child = spawn(process.execPath, [MAIN], {
    env: { PATH: process.env["PATH"], ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const out = { stdout: "", stderr: "" };
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    out.stdout += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    out.stderr += chunk;
  });
  const exited = once(child, "exit").then(([code]: ReadonlyArray<unknown>) =>
    typeof code === "number" ? code : null,
  );
  const run = { child, stdout: () => out.stdout, stderr: () => out.stderr, exited };
  runs.push(run);
  return run;
};

const LISTENING = /^verifier: listening on port (\d+)$/m;

const listeningPort = async (output: () => string): Promise<number> => {
  for (let attempt = 0; attempt < 300; attempt++) {
    const match = LISTENING.exec(output());
    if (match?.[1] !== undefined) {
      return Number(match[1]);
    }
    await sleep(20);
  }
  return expect.fail(`The verifier did not start. Output: ${output()}`);
};

const nonceFile = async (): Promise<string> => {
  await mkdir(SCRATCH, { recursive: true });
  return join(await mkdtemp(join(SCRATCH, "node-")), "nonce.json");
};

describe("the image entry point", () => {
  it("exits with code 1 and a clear message for an unknown ROLE", async () => {
    const run = runMain({ ROLE: "ledger" });

    expect(await run.exited).toBe(1);
    expect(run.stderr().trim()).toBe(
      'The role "ledger" is unknown. Set ROLE to one of: archive, indexer, monitor, relayer, screener, verifier.',
    );
    expect(run.stdout()).toBe("");
  });

  it("exits with code 1 and names the variable when the service config is bad", async () => {
    const [node] = TEST_NODES;
    const run = runMain({ ROLE: "verifier", ...verifierEnv(node, { VERIFIER_MLDSA_KEY: "0x12" }) });

    expect(await run.exited).toBe(1);
    expect(run.stderr()).toContain("verifier: The environment variable VERIFIER_MLDSA_KEY must be");
    expect(run.stderr()).not.toContain("0x12");
  });

  it("starts a verifier node whose health route responds, and stops on SIGTERM", async () => {
    const [, node] = TEST_NODES;
    const run = runMain({
      ROLE: "verifier",
      ...verifierEnv(node, { VERIFIER_NONCE_FILE: await nonceFile() }),
    });
    const port = await listeningPort(() => run.stdout() + run.stderr());

    const response = await fetch(`http://127.0.0.1:${port}/health`);
    expect(await response.json()).toStrictEqual({
      service: "verifier",
      status: "ok",
      nodeId: 2,
      lastNonce: null,
    });

    run.child.kill("SIGTERM");
    expect(await run.exited).toBe(0);
    expect(run.stdout()).toContain("verifier: stopped");
    expect(run.stdout()).not.toContain(node.seed);
    expect(run.stderr()).toBe("");
  });
});
