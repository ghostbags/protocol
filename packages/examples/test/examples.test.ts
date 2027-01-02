import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

const EXAMPLES = ["open-bag.ts", "shield.ts", "send.ts", "unshield.ts", "view-key.ts"];
const SOURCE = new URL("../src/", import.meta.url);

const sourceOf = (file: string): string => readFileSync(new URL(file, SOURCE), "utf8");

const importsOf = (source: string): ReadonlyArray<string> =>
  [...source.matchAll(/from "([^"]+)"/gu)].map((match) => match[1] ?? "");

const run = (file: string, env: Readonly<Record<string, string>>) =>
  spawnSync(process.execPath, [new URL(file, SOURCE).pathname, "100000"], {
    env: { PATH: process.env["PATH"] ?? "", ...env },
    encoding: "utf8",
    timeout: 60_000,
  });

describe("the examples", () => {
  it.each(EXAMPLES)("%s has less than 50 lines", (file) => {
    expect(sourceOf(file).trimEnd().split("\n").length).toBeLessThan(50);
  });

  it.each([...EXAMPLES, "config.ts"])("%s imports only the SDK, Node.js and the config", (file) => {
    const imports = importsOf(sourceOf(file));

    expect(imports.length).toBeGreaterThan(0);
    for (const name of imports) {
      expect(name).toMatch(/^(@ghostbags\/sdk(\/actions|\/chains)?|node:[a-z/]+|\.\/config\.ts)$/u);
    }
  });

  it.each(EXAMPLES)("%s names a missing setting and stops", (file) => {
    const result = run(file, {});

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Set GHOSTBAGS_[A-Z_]+\. See packages\/examples\/README\.md\./u);
  });

  it("stops with the tag of an SDK error and does not show the wallet key", () => {
    const key = `0x${"ab".repeat(31)}`;
    const result = run("open-bag.ts", {
      GHOSTBAGS_WALLET_KEY: key,
      GHOSTBAGS_BAG_PASSWORD: "example password",
      GHOSTBAGS_BAG_FILE: new URL("../src/no-such-folder/bag.seed", import.meta.url).pathname,
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("InvalidPrivateKeyError");
    expect(`${result.stdout}${result.stderr}`).not.toContain("abababab");
  });

  it("treats an empty setting as a missing one, as in a copy of .env.example", () => {
    const result = run("open-bag.ts", { GHOSTBAGS_POOL_ADDRESS: "", GHOSTBAGS_WALLET_KEY: "" });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Set GHOSTBAGS_WALLET_KEY.");
  });

  it("refuses a pool address that is not an address", () => {
    const result = run("open-bag.ts", { GHOSTBAGS_POOL_ADDRESS: "0x1234" });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("GHOSTBAGS_POOL_ADDRESS is not an address");
  });
});
