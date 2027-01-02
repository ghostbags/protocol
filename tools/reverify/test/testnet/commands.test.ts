import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const CLI = fileURLToPath(new URL("../../src/shell/cli.ts", import.meta.url));
const PROOF_FILE = fileURLToPath(
  new URL("../fixtures/testnet-proof-0x2bfd15a6.bin", import.meta.url),
);
const SCRATCH = join(import.meta.dirname, "..", "..", ".vitest", "testnet");
const RPC_URL = process.env["RPC_URL"] ?? "";

const PRIVATE_SEND_POOL = "0x1D16661e0945791cb4c3393b3D5a511E5dCB779d";
const PRIVATE_SEND_POOL_BLOCK = "50426684";
const SHIELD_POOL = "0x653A9674F460b4f08D88159dE8E5A787E2398e3E";
const SHIELD_POOL_BLOCK = "50424210";
const COMMIT_SHIELDS = "0x764b356375f72240a4ce99d7a09c0e7a50ae4efc8720dcaca53a0fdab7454565";
const PRIVATE_SEND = "0x23ef3416cd7e66895772b6362e31aa1fb2c1ec44fb21a8f91548e1957289926f";
const ARCHIVED_SEND = "0x97cea60780c96b2fe75f86ba66dd7cdee68c5b9a1758457cca8baefb175d0026";
const UNSHIELD_POOL = "0xE87221708b5e35155f189E7939305B63CeC8C9c3";
const UNSHIELD_POOL_BLOCK = "50430610";
const UNSHIELD = "0x448f24b62757299e89a5d7cb8bea62b8306719add0be1981954b6fc0c51a326d";

const reverify = (args: ReadonlyArray<string>) =>
  spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    env: { PATH: process.env["PATH"] ?? "", RPC_URL },
  });

describe.skipIf(RPC_URL === "")("reverify commands on X Layer testnet", () => {
  it.each([COMMIT_SHIELDS, PRIVATE_SEND, ARCHIVED_SEND, UNSHIELD])(
    "checks the Committee signatures of %s with the precompile",
    (hash) => {
      const result = reverify(["signatures", hash]);

      expect(result.stderr).toBe("");
      expect(result.stdout).toContain("committee signatures: VALID");
      expect(result.stdout).toContain("agrees with the chain: yes");
      expect(result.status).toBe(0);
    },
  );

  it.each([
    [SHIELD_POOL, SHIELD_POOL_BLOCK],
    [PRIVATE_SEND_POOL, PRIVATE_SEND_POOL_BLOCK],
    [UNSHIELD_POOL, UNSHIELD_POOL_BLOCK],
  ])("recomputes the shield commitments and the roots of the Pool %s", (pool, fromBlock) => {
    const result = reverify(["roots", pool, "--from-block", fromBlock]);

    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("recompute: VALID");
    expect(result.status).toBe(0);
  });

  it("re-verifies the archived proof of a private send", () => {
    const result = reverify(["proof", ARCHIVED_SEND, "--proof-file", PROOF_FILE]);

    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("re-verify: VALID");
    expect(result.status).toBe(0);
  });

  it("does not agree with the chain after one changed byte in the proof", () => {
    mkdirSync(SCRATCH, { recursive: true });
    const proof = readFileSync(PROOF_FILE);
    const changed = join(SCRATCH, "changed-proof.bin");
    writeFileSync(changed, proof.with(1000, (proof[1000] ?? 0) ^ 0x01));

    const result = reverify(["proof", ARCHIVED_SEND, "--proof-file", changed]);

    expect(result.stdout).toContain("STARK proof with the on-chain statement: FAIL");
    expect(result.stdout).toContain("agrees with the chain: no");
    expect(result.status).toBe(1);
  });
});
