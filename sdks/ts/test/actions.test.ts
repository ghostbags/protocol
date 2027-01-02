import { describe, expect, it } from "vite-plus/test";
import { xLayerTestnet } from "../src/chains/index.ts";
import { createGhostClient, http } from "../src/index.ts";

const actionNames = async (): Promise<ReadonlyArray<string>> =>
  Object.entries(await import("../src/actions/index.ts"))
    .filter(([name, value]) => typeof value === "function" && name !== "ghostActions")
    .map(([name]) => name);

describe("ghostActions", () => {
  it("adds every action of @ghostbags/sdk/actions to the client with extend", async () => {
    const { ghostActions } = await import("../src/actions/index.ts");
    const client = createGhostClient({
      chain: xLayerTestnet,
      transport: http("https://rpc.example"),
    }).extend(ghostActions);
    const methods = Object.entries(client)
      .filter(([, value]) => typeof value === "function")
      .map(([name]) => name);

    expect(methods).toStrictEqual(
      expect.arrayContaining([...(await actionNames()), "extend", "now", "randomBytes"]),
    );
  });
});
