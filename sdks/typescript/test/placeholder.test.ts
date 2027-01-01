import { describe, expect, it } from "vite-plus/test";

describe("placeholder", () => {
  it("loads the package entry point", async () => {
    await expect(import("../src/index.ts")).resolves.toBeDefined();
  });
});
