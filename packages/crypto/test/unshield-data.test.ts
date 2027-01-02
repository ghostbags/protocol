import { readFileSync } from "node:fs";
import { Result } from "better-result";
import { decodeAbiParameters, parseAbiParameters, sliceHex } from "viem";
import { describe, expect, it } from "vite-plus/test";
import {
  decodeUnshieldData,
  encodeTransactData,
  encodeUnshieldData,
  parseTransferProofVectors,
  parseUnshieldProofVectors,
  privateSendData,
  transactAction,
  UNSHIELD_ACTION,
  unshieldData,
  unshieldStatement,
} from "../src/index.ts";
import type { UnshieldData, UnshieldProofVector } from "../src/index.ts";

const vectors = parseUnshieldProofVectors(
  readFileSync(new URL("../../../vectors/unshield-proofs.json", import.meta.url), "utf8"),
).unwrap();

const partial = (): UnshieldProofVector => vectors[0] ?? expect.fail("No unshield vector.");

const whole = (): UnshieldProofVector => vectors[2] ?? expect.fail("No whole-note vector.");

const dataOf = (vector: UnshieldProofVector): UnshieldData =>
  unshieldData({
    statement: vector.statement,
    token: vector.token,
    appId: BigInt(vector.appId),
    maxAppFeeBps: vector.maxAppFeeBps,
    changeMemo: vector.changeMemo,
  }).unwrap();

const SOLIDITY_TYPE = parseAbiParameters(
  "uint8 action, (bytes root, bytes nullifier, uint256 amount, uint256 fee, address token, uint32 asset, bytes changeCommitment, address recipient, uint256 appId, uint16 maxAppFeeBps, bytes32 memoHash, bytes changeMemo) data",
);

describe("transact public data of an unshield", () => {
  it("takes the statement values, the recipient address, the app, the max app fee and the change memo", () => {
    const vector = partial();
    const data = dataOf(vector);

    expect(data).toMatchObject({
      root: `0x${vector.statement.root}`,
      nullifier: `0x${vector.statement.nullifier}`,
      amount: 600_000n,
      fee: 2000n,
      asset: 1,
      changeCommitment: `0x${vector.statement.changeCommitment ?? ""}`,
      recipient: "0x00000000000000000000000000000000000f4E5d",
      appId: 1n,
      maxAppFeeBps: 30,
      memoHash: vector.memoHash,
      changeMemo: vector.changeMemo,
    });
  });

  it("encodes as the ABI of (uint8 action, UnshieldData data) with action 1, as in the vectors", () => {
    const vector = partial();
    const encoded = encodeUnshieldData(dataOf(vector)).unwrap();
    const [action, decoded] = decodeAbiParameters(SOLIDITY_TYPE, encoded);

    expect(encoded).toBe(vector.publicData);
    expect(sliceHex(encoded, 0, 32)).toBe(`0x${"00".repeat(31)}01`);
    expect(action).toBe(UNSHIELD_ACTION);
    expect(decoded.amount).toBe(600_000n);
    expect(decoded.recipient).toBe("0x00000000000000000000000000000000000f4E5d");
    expect(decoded.changeMemo).toBe(vector.changeMemo);
  });

  it("has an empty change commitment and change memo when the whole note leaves", () => {
    const data = dataOf(whole());

    expect(data.changeCommitment).toBe("0x");
    expect(data.changeMemo).toBe("0x");
    expect(encodeUnshieldData(data).unwrap()).toBe(whole().publicData);
  });

  it("decodes what it encodes", () => {
    const data = dataOf(partial());

    expect(encodeUnshieldData(data).andThen(decodeUnshieldData).unwrap()).toEqual(data);
  });

  it.each([
    ["the partial unshield", partial],
    ["the whole-note unshield", whole],
  ] as const)("rebuilds the library statement of %s from the public data and the pool", (_, of) => {
    const vector = of();

    expect(
      unshieldStatement({
        chainId: BigInt(vector.chainId),
        pool: vector.pool,
        data: dataOf(vector),
      }).unwrap(),
    ).toEqual(vector.statement);
  });

  it("refuses a recipient word that is not a left-padded address", () => {
    const vector = partial();
    const result = unshieldData({
      statement: { ...vector.statement, recipient: "ff".repeat(32) },
      token: vector.token,
      appId: 1n,
      maxAppFeeBps: 30,
      changeMemo: vector.changeMemo,
    });

    expect(Result.isError(result) && result.error.field).toBe("recipient");
  });

  it.each([
    ["a change memo with no change note", whole, partial().changeMemo],
    ["no change memo with a change note", partial, "0x"],
  ] as const)("refuses %s", (_, of, changeMemo) => {
    const vector = of();
    const result = unshieldData({
      statement: vector.statement,
      token: vector.token,
      appId: BigInt(vector.appId),
      maxAppFeeBps: vector.maxAppFeeBps,
      changeMemo,
    });

    expect(Result.isError(result) && result.error.field).toBe("changeMemo");
  });

  it.each([
    ["maxAppFeeBps", { maxAppFeeBps: 65_536 }],
    ["appId", { appId: -1n }],
    ["token", { token: "0x12" }],
  ] as const)("refuses a bad %s", (field, override) => {
    const vector = partial();
    const result = unshieldData({
      statement: vector.statement,
      token: vector.token,
      appId: 1n,
      maxAppFeeBps: 30,
      changeMemo: vector.changeMemo,
      ...override,
    });

    expect(Result.isError(result) && result.error.field).toBe(field);
  });

  it("refuses public data of a private send", () => {
    const send =
      parseTransferProofVectors(
        readFileSync(new URL("../../../vectors/transfer-proofs.json", import.meta.url), "utf8"),
      ).unwrap()[0] ?? expect.fail("No transfer vector.");
    const encoded = privateSendData({
      statement: send.statement,
      token: partial().token,
      memos: send.memos,
    }).andThen(encodeTransactData);

    const result = encoded.andThen(decodeUnshieldData);

    expect(Result.isError(result) && result.error.field).toBe("action");
  });
});

describe("transactAction", () => {
  it("reads the action word of the public data", () => {
    expect(transactAction(partial().publicData).unwrap()).toBe("unshield");
    expect(transactAction(`0x${"00".repeat(32)}`).unwrap()).toBe("privateSend");
  });

  it("refuses an unknown action and bytes that have no action word", () => {
    expect(transactAction(`0x${"00".repeat(31)}02`).isErr()).toBe(true);
    expect(transactAction("0x12").isErr()).toBe(true);
  });
});
