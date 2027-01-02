import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  airIds,
  initSync,
  noteCommitment,
  owner,
  spendingKey,
  verifyUnshield as libraryVerifyUnshield,
} from "@orbinum/crypto";
import { Result } from "better-result";
import { encodePacked, keccak256 } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  noteTree,
  noteTreePath,
  noteTreeRoot,
  proveUnshield,
  recipientWord,
  unshieldMemoHash,
  verifyUnshield,
} from "../src/index.ts";
import type { UnshieldParameters } from "../src/index.ts";

const POOL_A = "0x5eed00000000000000000000000000000000a001";
const POOL_B = "0x5eed00000000000000000000000000000000b002";
const TOKEN = "0x0dC64E812D9Dd4Dd83fB00Fc874d2EA973130848";
const RECIPIENT = "0x00000000000000000000000000000000Fee0C0dE";
const CHAIN_ID = 1952n;
const ASSET = 1;
const SEED = new Uint8Array(32).fill(0x03);
const CHANGE_MEMO = new Uint8Array(101).fill(0x11);

const blindingOf = (byte: number): string => byte.toString(16).padStart(2, "0").repeat(48);

const counterRandom = (start: number) => {
  let next = start;
  return (length: number): Uint8Array => {
    next += 1;
    return Uint8Array.from({ length }, (_, at) => (next * 31 + at) % 256);
  };
};

let sk = "";
let ownerOfBag = "";

const bagNote = (value: bigint, blinding: string): string =>
  noteCommitment(value.toString(), ASSET, ownerOfBag, blinding);

const parameters = (overrides: Partial<UnshieldParameters> = {}): UnshieldParameters => {
  const blinding = blindingOf(0x05);
  const tree = noteTree([bagNote(1_000_000n, blinding)]).unwrap();
  return {
    chainId: CHAIN_ID,
    pool: POOL_A,
    spendingKey: sk,
    note: { value: 1_000_000n, blinding, path: noteTreePath(tree, 0).unwrap() },
    asset: ASSET,
    amount: 500_000n,
    fee: 2000n,
    recipient: RECIPIENT,
    token: TOKEN,
    appId: 7n,
    maxAppFeeBps: 30,
    change: { owner: ownerOfBag, blinding: blindingOf(0x06) },
    changeMemo: CHANGE_MEMO,
    randomBytes: counterRandom(1),
    ...overrides,
  };
};

const viemMemoHash = (
  pool: `0x${string}`,
  appId: bigint,
  maxAppFeeBps: number,
  changeMemo: Uint8Array,
): string =>
  keccak256(
    encodePacked(
      ["string", "bytes32", "uint256", "uint16", "address", "bytes32"],
      [
        "GhostBags.v1.unshield",
        keccak256(encodePacked(["string", "uint256", "address"], ["GhostBags.v1", CHAIN_ID, pool])),
        appId,
        maxAppFeeBps,
        TOKEN,
        keccak256(changeMemo),
      ],
    ),
  );

const libraryAccepts = (statement: object, proof: Uint8Array): boolean =>
  Result.try(() => libraryVerifyUnshield(JSON.stringify(statement), proof)).isOk();

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
  sk = spendingKey(SEED, 0);
  ownerOfBag = owner(sk);
});

describe("unshieldMemoHash", () => {
  it("is keccak256 of the unshield tag, the domain, the app, the max app fee, the token and the change memo hash", () => {
    const memoHash = unshieldMemoHash({
      chainId: CHAIN_ID,
      pool: POOL_A,
      appId: 7n,
      maxAppFeeBps: 30,
      token: TOKEN,
      changeMemo: CHANGE_MEMO,
    });

    expect(memoHash.unwrap()).toBe(viemMemoHash(POOL_A, 7n, 30, CHANGE_MEMO));
  });

  it("hashes an empty change memo when the note leaves in full", () => {
    const memoHash = unshieldMemoHash({
      chainId: CHAIN_ID,
      pool: POOL_A,
      appId: 0n,
      maxAppFeeBps: 0,
      token: TOKEN,
      changeMemo: new Uint8Array(),
    });

    expect(memoHash.unwrap()).toBe(viemMemoHash(POOL_A, 0n, 0, new Uint8Array()));
  });

  it.each([
    ["maxAppFeeBps", { maxAppFeeBps: 65_536 }],
    ["appId", { appId: -1n }],
    ["token", { token: "0x1234" }],
    ["pool", { pool: "0x1234" }],
  ] as const)("refuses a bad %s", (field, override) => {
    const memoHash = unshieldMemoHash({
      chainId: CHAIN_ID,
      pool: POOL_A,
      appId: 7n,
      maxAppFeeBps: 30,
      token: TOKEN,
      changeMemo: CHANGE_MEMO,
      ...override,
    });

    expect(memoHash.isErr() && memoHash.error).toMatchObject({ field });
  });
});

describe("recipientWord", () => {
  it("left-pads the EVM address to 32 bytes", () => {
    expect(recipientWord(RECIPIENT).unwrap()).toBe(
      "000000000000000000000000" + "00000000000000000000000000000000fee0c0de",
    );
  });

  it("refuses a value that is not an address", () => {
    expect(recipientWord("0x12").isErr()).toBe(true);
  });
});

describe("proveUnshield", () => {
  it("makes an unshield/v1 proof that the library verifier accepts", () => {
    const { proof, statement } = proveUnshield(parameters()).unwrap();

    expect(statement.air).toBe(JSON.parse(airIds()).unshield);
    expect(statement.air).toBe("orbinum/unshield/v1");
    expect(libraryAccepts(statement, proof)).toBe(true);
  });

  it("puts the amount, the Network fee, the root, the recipient and the change note in the statement", () => {
    const { statement } = proveUnshield(parameters()).unwrap();
    const tree = noteTree([bagNote(1_000_000n, blindingOf(0x05))]).unwrap();

    expect(statement).toMatchObject({
      amount: "500000",
      fee: "2000",
      asset: ASSET,
      root: noteTreeRoot(tree).unwrap(),
      recipient: "00000000000000000000000000000000000000000000000000000000fee0c0de",
      changeCommitment: noteCommitment("498000", ASSET, ownerOfBag, blindingOf(0x06)),
    });
    expect(`0x${statement.memoHash}`).toBe(viemMemoHash(POOL_A, 7n, 30, CHANGE_MEMO));
  });

  it("has no change commitment when the whole note leaves", () => {
    const { proof, statement } = proveUnshield(
      parameters({ amount: 998_000n, change: undefined, changeMemo: new Uint8Array() }),
    ).unwrap();

    expect(statement.changeCommitment).toBeNull();
    expect(`0x${statement.memoHash}`).toBe(viemMemoHash(POOL_A, 7n, 30, new Uint8Array()));
    expect(libraryAccepts(statement, proof)).toBe(true);
  });

  it("gives a NoteTooSmallError when the amount and the fee are more than the note", () => {
    const result = proveUnshield(parameters({ amount: 999_000n }));

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "NoteTooSmallError",
      noteValue: 1_000_000n,
      amount: 999_000n,
      fee: 2000n,
    });
  });

  it.each([
    ["recipient", { recipient: "0x1234" }],
    ["amount", { amount: -1n }],
    ["fee", { fee: 2n ** 128n }],
    ["spendingKey", { spendingKey: "ff".repeat(48) }],
    ["change", { change: undefined }],
    ["changeMemo", { changeMemo: new Uint8Array() }],
    ["maxAppFeeBps", { maxAppFeeBps: 1.5 }],
    ["pool", { pool: "0x1234" }],
  ] as const)("gives an InvalidUnshieldError for a bad %s", (field, override) => {
    const result = proveUnshield(parameters(override));

    expect(result.isErr() && result.error).toMatchObject({ _tag: "InvalidUnshieldError", field });
  });

  it("gives an InvalidUnshieldError for a change memo when the whole note leaves", () => {
    const result = proveUnshield(parameters({ amount: 998_000n, change: undefined }));

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidUnshieldError",
      field: "changeMemo",
    });
  });
});

describe("verifyUnshield", () => {
  const binding = {
    chainId: CHAIN_ID,
    pool: POOL_A,
    appId: 7n,
    maxAppFeeBps: 30,
    token: TOKEN,
    changeMemo: CHANGE_MEMO,
  } as const;

  it("verifies with its own chain, pool, app, max app fee, token and change memo", () => {
    const { proof, statement } = proveUnshield(parameters()).unwrap();

    expect(verifyUnshield({ ...binding, statement, proof }).unwrap()).toEqual(statement);
  });

  it.each([
    ["another pool", { pool: POOL_B }],
    ["another chain", { chainId: 196n }],
    ["another app", { appId: 8n }],
    ["another max app fee", { maxAppFeeBps: 31 }],
    ["another token", { token: "0x0000000000000000000000000000000000000001" }],
    ["another change memo", { changeMemo: new Uint8Array(101).fill(0x12) }],
  ] as const)("does not verify with %s", (_, override) => {
    const { proof, statement } = proveUnshield(parameters()).unwrap();

    const result = verifyUnshield({ ...binding, ...override, statement, proof });

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidUnshieldProofError",
      reason: "proof",
    });
  });

  it("does not verify with another recipient", () => {
    const { proof, statement } = proveUnshield(parameters()).unwrap();
    const recipient = "00".repeat(12) + "11".repeat(20);

    const result = verifyUnshield({ ...binding, statement: { ...statement, recipient }, proof });

    expect(result.isErr() && result.error).toMatchObject({ _tag: "InvalidUnshieldProofError" });
  });
});
