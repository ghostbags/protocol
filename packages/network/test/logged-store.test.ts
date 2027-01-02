import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { keccak256 } from "viem";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { directoryStore, loggedStore } from "../src/index.ts";
import { testProof } from "./archive-uploads.ts";

const SCRATCH = join(import.meta.dirname, "..", ".vitest", "logged-store");
const folders: Array<string> = [];

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true })));
});

const blockedStore = async () => {
  await mkdir(SCRATCH, { recursive: true });
  const folder = await mkdtemp(join(SCRATCH, "copy-"));
  folders.push(folder);
  const file = join(folder, "a-file");
  await writeFile(file, "not a folder");
  return directoryStore(file);
};

describe("a logged proof store", () => {
  it("writes one line with the copy and the cause when a write fails", async () => {
    const lines: Array<string> = [];
    const store = loggedStore(await blockedStore(), 2, (line) => lines.push(line));
    const proof = testProof(51);

    const put = await store.put(keccak256(proof), proof);

    expect(put.isErr()).toBe(true);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^archive: copy 2: The directory copy at .* cannot write the proof\. \(Error: .*ENOTDIR/,
    );
  });

  it("writes nothing when the store works", async () => {
    const lines: Array<string> = [];
    await mkdir(SCRATCH, { recursive: true });
    const folder = await mkdtemp(join(SCRATCH, "copy-"));
    folders.push(folder);
    const store = loggedStore(directoryStore(folder), 1, (line) => lines.push(line));
    const proof = testProof(52);

    await store.put(keccak256(proof), proof);
    await store.get(keccak256(proof));

    expect(lines).toEqual([]);
  });
});
