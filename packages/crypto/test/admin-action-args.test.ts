import { describe, expect, it } from "vite-plus/test";
import { parseAdminActionArgs } from "../src/index.ts";

const HASH_1 = `0x${"11".repeat(32)}`;
const HASH_2 = `0x${"22".repeat(32)}`;
const HASH_3 = `0x${"33".repeat(32)}`;
const TOKEN = "0x5eed0000000000000000000000000000000070c2";

describe("parseAdminActionArgs", () => {
  it("reads each action from its command-line words", () => {
    expect(parseAdminActionArgs(["pause"]).unwrap()).toEqual({ kind: "pause" });
    expect(parseAdminActionArgs(["unpause"]).unwrap()).toEqual({ kind: "unpause" });
    expect(parseAdminActionArgs(["cancel", HASH_1]).unwrap()).toEqual({
      kind: "cancel",
      actionId: HASH_1,
    });
    expect(
      parseAdminActionArgs(["setLimits", "100000", "100000000", "5000000000"]).unwrap(),
    ).toEqual({
      kind: "setLimits",
      minShield: 100_000n,
      maxShield: 100_000_000n,
      poolCap: 5_000_000_000n,
    });
    expect(parseAdminActionArgs(["setProtocolFee", "20"]).unwrap()).toEqual({
      kind: "setProtocolFee",
      protocolFeeBps: 20,
    });
    expect(parseAdminActionArgs(["setToken", TOKEN, "false"]).unwrap()).toEqual({
      kind: "setToken",
      token: TOKEN,
      approved: false,
    });
    expect(parseAdminActionArgs(["setCommitteeKeys", HASH_1, HASH_2, HASH_3]).unwrap()).toEqual({
      kind: "setCommitteeKeys",
      keyHashes: [HASH_1, HASH_2, HASH_3],
    });
    expect(parseAdminActionArgs(["setScreenerKey", HASH_2]).unwrap()).toEqual({
      kind: "setScreenerKey",
      keyHash: HASH_2,
    });
  });

  it.each([
    [["stop"]],
    [[]],
    [["pause", "now"]],
    [["cancel"]],
    [["setLimits", "1", "2"]],
    [["setLimits", "1", "2", "-3"]],
    [["setProtocolFee", "1.5"]],
    [["setToken", TOKEN, "yes"]],
    [["setToken", "0x12", "true"]],
    [["setScreenerKey", "0x12"]],
  ])("rejects %j", (words) => {
    const result = parseAdminActionArgs(words);

    expect(result.isErr() && result.error._tag).toBe("InvalidAdminActionArgsError");
  });
});
