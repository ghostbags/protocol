import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vite-plus/test";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const FIXTURE = fileURLToPath(new URL("fixtures/anvil-deploy-sample.json", import.meta.url));
const OUT = fileURLToPath(new URL("../.vitest/deployments/", import.meta.url));

describe("record CLI", () => {
  beforeEach(() => {
    rmSync(OUT, { recursive: true, force: true });
    mkdirSync(OUT, { recursive: true });
  });

  it("writes the deployments file of each contract in the broadcast", () => {
    const stdout = execFileSync(process.execPath, [CLI, FIXTURE, OUT], { encoding: "utf8" });

    const written: unknown = JSON.parse(readFileSync(`${OUT}31337/Sample.json`, "utf8"));
    expect(written).toMatchObject({
      contract: "Sample",
      chainId: 31_337,
      address: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
    });
    expect(stdout).toContain("Sample 0x5FbDB2315678afecb367f032d93F642f64180aa3");
  });

  it("exits with an error and writes nothing for a missing broadcast log", () => {
    const run = spawnSync(process.execPath, [CLI, `${OUT}missing.json`, OUT], { encoding: "utf8" });

    expect(run.status).toBe(1);
    expect(run.stderr).toContain("missing.json");
    expect(existsSync(`${OUT}31337/Sample.json`)).toBe(false);
  });

  it("prints the usage without arguments", () => {
    const run = spawnSync(process.execPath, [CLI], { encoding: "utf8" });

    expect(run.status).toBe(2);
    expect(run.stderr).toContain("Usage");
  });
});
