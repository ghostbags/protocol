import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { deploymentFiles } from "../src/index.ts";

const ANVIL_BROADCAST = readFileSync(
  new URL("fixtures/anvil-deploy-sample.json", import.meta.url),
  "utf8",
);

const withBroadcast = (change: (broadcast: Readonly<object>) => Readonly<object>): string => {
  const parsed: unknown = JSON.parse(ANVIL_BROADCAST);
  if (typeof parsed !== "object" || parsed === null) {
    return expect.fail("the fixture is not a JSON object");
  }
  return JSON.stringify(change({ ...parsed }));
};

const transactionsOf = (broadcast: Readonly<object>): ReadonlyArray<unknown> =>
  "transactions" in broadcast && Array.isArray(broadcast.transactions)
    ? broadcast.transactions
    : [];

describe("deploymentFiles", () => {
  it("writes one file per deployed contract under its chain id", () => {
    const result = deploymentFiles(ANVIL_BROADCAST);

    expect(result.isOk() && result.value).toMatchObject([
      {
        path: "31337/Sample.json",
        content: `${JSON.stringify(
          {
            contract: "Sample",
            chainId: 31_337,
            address: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
            transactionHash: "0xbd8c0bd7e37340ee85f028130c4bbbcc077abb2070d80ad63e32bc51e69491b8",
            blockNumber: 1,
            deployer: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
          },
          null,
          2,
        )}\n`,
      },
    ]);
  });

  it("refuses a broadcast log that is not JSON", () => {
    const result = deploymentFiles("not json");

    expect(result.isErr() && result.error._tag).toBe("BroadcastJsonError");
  });

  it("refuses a broadcast log with a bad shape", () => {
    const result = deploymentFiles(withBroadcast((broadcast) => ({ ...broadcast, chain: "1952" })));

    expect(result.isErr() && result.error._tag).toBe("BroadcastShapeError");
  });

  it("refuses a deployment with no receipt", () => {
    const result = deploymentFiles(withBroadcast((broadcast) => ({ ...broadcast, receipts: [] })));

    expect(result.isErr() && result.error._tag).toBe("MissingReceiptError");
  });

  it("refuses a deployment whose transaction reverted", () => {
    const result = deploymentFiles(
      withBroadcast((broadcast) => ({
        ...broadcast,
        receipts: [
          {
            transactionHash: "0xbd8c0bd7e37340ee85f028130c4bbbcc077abb2070d80ad63e32bc51e69491b8",
            status: "0x0",
            blockNumber: "0x1",
            from: "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
            contractAddress: null,
          },
        ],
      })),
    );

    expect(result.isErr() && result.error._tag).toBe("RevertedDeploymentError");
  });

  it("refuses two deployments of one contract in one broadcast", () => {
    const result = deploymentFiles(
      withBroadcast((broadcast) => ({
        ...broadcast,
        transactions: [...transactionsOf(broadcast), ...transactionsOf(broadcast)],
      })),
    );

    expect(result.isErr() && result.error._tag).toBe("DuplicateContractError");
  });
});
