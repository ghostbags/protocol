import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach } from "vite-plus/test";
import { directoryStore } from "../src/index.ts";
import { describeProofStore } from "./proof-store-contract.ts";

const SCRATCH = join(import.meta.dirname, "..", ".vitest", "directory-store");
const folders: Array<string> = [];

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true })));
});

describeProofStore("directory", async () => {
  await mkdir(SCRATCH, { recursive: true });
  const folder = await mkdtemp(join(SCRATCH, "copy-"));
  folders.push(folder);
  return directoryStore(folder);
});
