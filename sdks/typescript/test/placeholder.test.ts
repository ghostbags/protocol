import { describe, expect, it } from "vitest";

describe("placeholder", () => {
  it("loads the package entry point", async () => {
    await expect(import("../src/index.js")).resolves.toBeDefined();
  });
});
