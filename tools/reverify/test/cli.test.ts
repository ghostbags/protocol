import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const CLI = fileURLToPath(new URL("../src/shell/cli.ts", import.meta.url));
const HASH = `0x${"ab".repeat(32)}`;

const run = (args: ReadonlyArray<string>, env: Readonly<Record<string, string>> = {}) =>
  spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    env: { PATH: process.env["PATH"] ?? "", ...env },
  });

describe("reverify CLI", () => {
  it("prints the usage without a command", () => {
    const result = run([]);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Usage");
  });

  it("needs an RPC URL", () => {
    const result = run(["signatures", HASH]);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain("RPC_URL");
  });

  it("needs exactly one proof source", () => {
    const result = run(["proof", HASH, "--rpc", "http://127.0.0.1:9"]);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain("--archive");
  });

  it("needs a start block for the roots", () => {
    const result = run(["roots", "0x1D16661e0945791cb4c3393b3D5a511E5dCB779d"], {
      RPC_URL: "http://127.0.0.1:9",
    });

    expect(result.status).toBe(2);
    expect(result.stderr).toContain("--from-block");
  });

  it("needs a log range of at least 1 block", () => {
    const result = run(
      [
        "roots",
        "0x1D16661e0945791cb4c3393b3D5a511E5dCB779d",
        "--from-block",
        "1",
        "--log-range",
        "0",
      ],
      { RPC_URL: "http://127.0.0.1:9" },
    );

    expect(result.status).toBe(2);
    expect(result.stderr).toContain("--log-range");
  });

  it("needs a start block that is not after the end block", () => {
    const result = run(
      [
        "roots",
        "0x1D16661e0945791cb4c3393b3D5a511E5dCB779d",
        "--from-block",
        "10",
        "--to-block",
        "5",
      ],
      { RPC_URL: "http://127.0.0.1:9" },
    );

    expect(result.status).toBe(2);
    expect(result.stderr).toContain("--to-block");
  });

  it("exits with 3 when it cannot read the chain", () => {
    const result = run(["signatures", HASH, "--rpc", "http://127.0.0.1:9"]);

    expect(result.status).toBe(3);
    expect(result.stderr).toContain("Cannot read");
  });
});
