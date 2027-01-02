import { encodeAbiParameters, encodePacked, keccak256 } from "viem";
import { describe, expect, it } from "vite-plus/test";
import {
  ADMIN_ACTION_TAG,
  ADMIN_ACTIONS,
  adminActionCode,
  adminActionData,
  adminActionDigest,
} from "../src/index.ts";
import type { AdminAction, AdminActionFields, Hex } from "../src/index.ts";

const ADMIN: Hex = "0x5eed0000000000000000000000000000000000ad";
const KEY_1: Hex = "0x1111111111111111111111111111111111111111111111111111111111111111";
const KEY_2: Hex = "0x2222222222222222222222222222222222222222222222222222222222222222";
const KEY_3: Hex = "0x3333333333333333333333333333333333333333333333333333333333333333";

const fieldsOf = (action: AdminAction, nonce = 7n): AdminActionFields => ({
  chainId: 1952n,
  admin: ADMIN,
  nonce,
  action,
});

const independentDigest = (code: number, data: Hex, nonce: bigint): Hex =>
  keccak256(
    encodePacked(
      ["string", "bytes32", "uint8", "bytes32", "uint256"],
      [
        "GhostBags.v1.admin",
        keccak256(encodePacked(["string", "uint256", "address"], ["GhostBags.v1", 1952n, ADMIN])),
        code,
        keccak256(data),
        nonce,
      ],
    ),
  );

const fieldOf = (fields: AdminActionFields): string | undefined =>
  adminActionDigest(fields).match({ ok: () => undefined, err: (error) => error.field });

describe("admin actions", () => {
  it("numbers the actions in the order of the GhostAdmin enum", () => {
    expect(ADMIN_ACTION_TAG).toBe("GhostBags.v1.admin");
    expect(ADMIN_ACTIONS).toEqual([
      "pause",
      "unpause",
      "cancel",
      "setLimits",
      "setProtocolFee",
      "setToken",
      "setCommitteeKeys",
      "setScreenerKey",
    ]);
    expect(adminActionCode({ kind: "pause" })).toBe(0);
    expect(adminActionCode({ kind: "setScreenerKey", keyHash: KEY_1 })).toBe(7);
  });

  it("gives pause and unpause empty data", () => {
    expect(adminActionData({ kind: "pause" }).unwrap()).toBe("0x");
    expect(adminActionData({ kind: "unpause" }).unwrap()).toBe("0x");
  });

  it("ABI-encodes the parameters of every other action", () => {
    expect(adminActionData({ kind: "cancel", actionId: KEY_1 }).unwrap()).toBe(KEY_1);
    expect(
      adminActionData({
        kind: "setLimits",
        minShield: 100_000n,
        maxShield: 100_000_000n,
        poolCap: 5_000_000_000n,
      }).unwrap(),
    ).toBe(
      encodeAbiParameters(
        [{ type: "uint64" }, { type: "uint64" }, { type: "uint64" }],
        [100_000n, 100_000_000n, 5_000_000_000n],
      ),
    );
    expect(adminActionData({ kind: "setProtocolFee", protocolFeeBps: 20 }).unwrap()).toBe(
      `0x${"14".padStart(64, "0")}`,
    );
    expect(
      adminActionData({
        kind: "setToken",
        token: "0x00000000000000000000000000000000000070c2",
        approved: true,
      }).unwrap(),
    ).toBe(`0x${"70c2".padStart(64, "0")}${"1".padStart(64, "0")}`);
    expect(
      adminActionData({ kind: "setCommitteeKeys", keyHashes: [KEY_1, KEY_2, KEY_3] }).unwrap(),
    ).toBe(`0x${KEY_1.slice(2)}${KEY_2.slice(2)}${KEY_3.slice(2)}`);
    expect(adminActionData({ kind: "setScreenerKey", keyHash: KEY_2 }).unwrap()).toBe(KEY_2);
  });

  it("signs the tag, the GhostAdmin domain, the action, the hash of its data and the nonce", () => {
    const action: AdminAction = { kind: "setProtocolFee", protocolFeeBps: 20 };

    expect(adminActionDigest(fieldsOf(action)).unwrap()).toBe(
      independentDigest(4, adminActionData(action).unwrap(), 7n),
    );
    expect(adminActionDigest(fieldsOf({ kind: "pause" }, 0n)).unwrap()).toBe(
      independentDigest(0, "0x", 0n),
    );
  });

  it("gives a new digest for another nonce, chain or GhostAdmin", () => {
    const fields = fieldsOf({ kind: "pause" });
    const digest = adminActionDigest(fields).unwrap();

    expect(adminActionDigest({ ...fields, nonce: 8n }).unwrap()).not.toBe(digest);
    expect(adminActionDigest({ ...fields, chainId: 196n }).unwrap()).not.toBe(digest);
    expect(
      adminActionDigest({
        ...fields,
        admin: "0x5eed0000000000000000000000000000000000ae",
      }).unwrap(),
    ).not.toBe(digest);
  });

  it("names the field that is out of range", () => {
    expect(fieldOf({ ...fieldsOf({ kind: "pause" }), admin: "0x1234" })).toBe("admin");
    expect(fieldOf(fieldsOf({ kind: "pause" }, -1n))).toBe("nonce");
    expect(fieldOf(fieldsOf({ kind: "setProtocolFee", protocolFeeBps: 65_536 }))).toBe("action");
    expect(
      fieldOf(fieldsOf({ kind: "setLimits", minShield: 1n, maxShield: 2n ** 64n, poolCap: 3n })),
    ).toBe("action");
    expect(fieldOf(fieldsOf({ kind: "setScreenerKey", keyHash: "0x12" }))).toBe("action");
    expect(fieldOf(fieldsOf({ kind: "setToken", token: "0x12", approved: true }))).toBe("action");
  });
});
