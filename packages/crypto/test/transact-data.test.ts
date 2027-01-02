import { Result } from "better-result";
import { decodeAbiParameters, getAddress, parseAbiParameters, sliceHex } from "viem";
import { describe, expect, it } from "vite-plus/test";
import {
  decodeTransactData,
  encodeTransactData,
  parseTransferProofVectors,
  privateSendData,
  privateSendStatement,
  PRIVATE_SEND_ACTION,
} from "../src/index.ts";
import type { PrivateSendData, TransferProofVector } from "../src/index.ts";
import { readFileSync } from "node:fs";

const TOKEN = "0x00000000000000000000000000000000000a11ce";

const vectors = parseTransferProofVectors(
  readFileSync(new URL("../../../vectors/transfer-proofs.json", import.meta.url), "utf8"),
).unwrap();

const first = (): TransferProofVector => vectors[0] ?? expect.fail("No transfer proof vector.");

const dataOf = (vector: TransferProofVector): PrivateSendData =>
  privateSendData({ statement: vector.statement, token: TOKEN, memos: vector.memos }).unwrap();

const SOLIDITY_TYPE = parseAbiParameters(
  "uint8 action, (bytes[2] roots, bytes[2] nullifiers, bytes[2] commitments, address token, uint32 asset, uint256 fee, bytes32 memoHash, bytes[2] memos) data",
);

describe("transact public data of a private send", () => {
  it("takes the roots, nullifiers, commitments, asset and fee of the statement, with 0x", () => {
    const vector = first();
    const data = dataOf(vector);
    expect(data.roots).toEqual(vector.statement.roots.map((root) => `0x${root}`));
    expect(data.nullifiers).toEqual(vector.statement.nullifiers.map((value) => `0x${value}`));
    expect(data.commitments).toEqual(vector.statement.commitments.map((value) => `0x${value}`));
    expect(data.asset).toBe(1);
    expect(data.fee).toBe(BigInt(vector.statement.fee));
    expect(data.token).toBe(getAddress(TOKEN));
    expect(data.memoHash).toBe(vector.memoHash);
    expect(data.memos).toEqual(vector.memos);
  });

  it("encodes as the ABI of (uint8 action, PrivateSendData data) with action 0", () => {
    const vector = first();
    const encoded = encodeTransactData(dataOf(vector)).unwrap();
    expect(sliceHex(encoded, 0, 32)).toBe(`0x${"00".repeat(32)}`);
    expect(sliceHex(encoded, 32, 64)).toBe(`0x${"00".repeat(31)}40`);
    const [action, decoded] = decodeAbiParameters(SOLIDITY_TYPE, encoded);
    expect(action).toBe(PRIVATE_SEND_ACTION);
    expect(decoded.roots).toEqual(vector.statement.roots.map((root) => `0x${root}`));
    expect(decoded.token.toLowerCase()).toBe(TOKEN);
    expect(decoded.asset).toBe(1);
    expect(decoded.fee).toBe(2000n);
    expect(decoded.memoHash).toBe(vector.memoHash);
    expect(decoded.memos).toEqual(vector.memos);
  });

  it("decodes what it encodes", () => {
    const data = dataOf(first());
    const decoded = encodeTransactData(data).andThen(decodeTransactData).unwrap();
    expect(decoded).toEqual(data);
  });

  it("rebuilds the library statement from the public data and the pool", () => {
    const vector = first();
    const statement = privateSendStatement({
      chainId: BigInt(vector.chainId),
      pool: vector.pool,
      data: dataOf(vector),
    }).unwrap();
    expect(statement).toEqual(vector.statement);
  });

  it("refuses a root that is not a digest", () => {
    const vector = first();
    const result = privateSendData({
      statement: { ...vector.statement, roots: ["00", vector.statement.roots[1] ?? ""] },
      token: TOKEN,
      memos: vector.memos,
    });
    expect(Result.isError(result) && result.error._tag).toBe("TransactDataError");
    expect(Result.isError(result) && result.error.field).toBe("roots");
  });

  it("refuses a token that is not an address", () => {
    const vector = first();
    const result = privateSendData({
      statement: vector.statement,
      token: "0x12",
      memos: vector.memos,
    });
    expect(Result.isError(result) && result.error.field).toBe("token");
  });

  it("refuses public data of another action", () => {
    const encoded = encodeTransactData(dataOf(first())).unwrap();
    const other = `0x${"00".repeat(31)}01${encoded.slice(66)}` as const;
    const result = decodeTransactData(other);
    expect(Result.isError(result) && result.error.field).toBe("action");
  });

  it("refuses bytes that are not the ABI encoding", () => {
    const result = decodeTransactData("0x1234");
    expect(Result.isError(result) && result.error._tag).toBe("TransactDataError");
  });
});
