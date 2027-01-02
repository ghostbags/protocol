import { describe, expect, it } from "vite-plus/test";
import { planBatches, withDenyList } from "../src/index.ts";
import type { QueuedShield } from "../src/index.ts";

const TOKEN_A = "0x0dC64E812D9Dd4Dd83fB00Fc874d2EA973130848";
const TOKEN_B = "0x779Ded0c9e1022225f8E0630b35a9b54bE713736";
const CLEAN = "0xC8973D0c369B35CD95bee364715dD123D454296E";
const LISTED = "0x00000000000000000000000000000000000000aA";

const LIST = withDenyList({ addresses: [] }, [LISTED]);

const shield = (
  id: bigint,
  depositor: string,
  token: string = TOKEN_A,
  appId: bigint = 1n,
): QueuedShield => ({ id, depositor, token, appId });

describe("screening batches", () => {
  it("puts the shields of clean depositors with the same token and App in one approval", () => {
    expect(
      planBatches([shield(1n, CLEAN), shield(2n, CLEAN), shield(3n, CLEAN)], LIST, 50),
    ).toEqual([{ decision: "approve", shieldIds: [1n, 2n, 3n] }]);
  });

  it("makes one approval for each token and App", () => {
    const shields = [
      shield(1n, CLEAN, TOKEN_A, 1n),
      shield(2n, CLEAN, TOKEN_B, 1n),
      shield(3n, CLEAN, TOKEN_A, 2n),
      shield(4n, CLEAN, TOKEN_A.toLowerCase(), 1n),
      shield(5n, CLEAN, TOKEN_B, 1n),
    ];
    expect(planBatches(shields, LIST, 50)).toEqual([
      { decision: "approve", shieldIds: [1n, 4n] },
      { decision: "approve", shieldIds: [2n, 5n] },
      { decision: "approve", shieldIds: [3n] },
    ]);
  });

  it("rejects the shields of listed depositors in one batch, with any token and App", () => {
    const shields = [
      shield(1n, LISTED.toLowerCase(), TOKEN_A, 1n),
      shield(2n, CLEAN),
      shield(3n, LISTED, TOKEN_B, 7n),
    ];
    expect(planBatches(shields, LIST, 50)).toEqual([
      { decision: "reject", shieldIds: [1n, 3n] },
      { decision: "approve", shieldIds: [2n] },
    ]);
  });

  it("splits a batch that has more shields than the batch limit", () => {
    const shields = [1n, 2n, 3n, 4n, 5n].map((id) => shield(id, CLEAN));
    expect(planBatches(shields, LIST, 2)).toEqual([
      { decision: "approve", shieldIds: [1n, 2n] },
      { decision: "approve", shieldIds: [3n, 4n] },
      { decision: "approve", shieldIds: [5n] },
    ]);
  });

  it("makes no batch when no shield waits", () => {
    expect(planBatches([], LIST, 50)).toEqual([]);
  });
});
