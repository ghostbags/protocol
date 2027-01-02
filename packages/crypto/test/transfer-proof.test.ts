import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  airIds,
  initSync,
  noteCommitment,
  owner,
  spendingKey,
  verifyTransfer,
} from "@orbinum/crypto";
import { Result } from "better-result";
import { encodePacked, keccak256 } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  noteTree,
  noteTreePath,
  noteTreeRoot,
  privateSendMemoHash,
  provePrivateSend,
  proverEntropy,
  verifyPrivateSend,
} from "../src/index.ts";
import type { PrivateSendParameters } from "../src/index.ts";

const POOL_A = "0x5eed00000000000000000000000000000000a001";
const POOL_B = "0x5eed00000000000000000000000000000000b002";
const CHAIN_ID = 1952n;
const ASSET = 1;
const SENDER_SEED = new Uint8Array(32).fill(0x03);
const RECEIVER_SEED = new Uint8Array(32).fill(0x7f);
const MEMOS = [new Uint8Array(101).fill(0x11), new Uint8Array(1317).fill(0x22)] as const;

const blindingOf = (byte: number): string => byte.toString(16).padStart(2, "0").repeat(48);

const counterRandom = (start: number) => {
  let next = start;
  return (length: number): Uint8Array => {
    next += 1;
    return Uint8Array.from({ length }, (_, at) => (next * 31 + at) % 256);
  };
};

let sender = { sk: "", owner: "" };
let receiverOwner = "";

const senderNote = (value: bigint, blinding: string): string =>
  noteCommitment(value.toString(), ASSET, sender.owner, blinding);

const parameters = (overrides: Partial<PrivateSendParameters> = {}): PrivateSendParameters => {
  const blinding = blindingOf(0x05);
  const tree = noteTree([senderNote(1_000_000n, blinding)]).unwrap();
  return {
    chainId: CHAIN_ID,
    pool: POOL_A,
    spendingKey: sender.sk,
    inputs: [{ value: 1_000_000n, blinding, path: noteTreePath(tree, 0).unwrap() }],
    outputs: [
      { value: 700_000n, owner: receiverOwner, blinding: blindingOf(0x06) },
      { value: 298_000n, owner: sender.owner, blinding: blindingOf(0x07) },
    ],
    asset: ASSET,
    fee: 2000n,
    memos: MEMOS,
    randomBytes: counterRandom(1),
    ...overrides,
  };
};

const viemMemoHash = (pool: `0x${string}`, chainId: bigint): string =>
  keccak256(
    encodePacked(
      ["bytes32", "bytes32", "bytes32"],
      [
        keccak256(encodePacked(["string", "uint256", "address"], ["GhostBags.v1", chainId, pool])),
        keccak256(MEMOS[0]),
        keccak256(MEMOS[1]),
      ],
    ),
  );

const libraryAccepts = (statement: string, proof: Uint8Array): boolean =>
  Result.try(() => verifyTransfer(statement, proof)).isOk();

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
  const sk = spendingKey(SENDER_SEED, 0);
  sender = { sk, owner: owner(sk) };
  receiverOwner = owner(spendingKey(RECEIVER_SEED, 0));
});

describe("provePrivateSend", () => {
  it("makes a proof that the library verifier accepts", () => {
    const { proof, statement } = provePrivateSend(parameters()).unwrap();

    expect(() => verifyTransfer(JSON.stringify(statement), proof)).not.toThrow();
  });

  it("makes a transfer/v1-n2 proof with the Network fee and the note tree root", () => {
    const input = parameters();
    const { statement } = provePrivateSend(input).unwrap();
    const tree = noteTree([senderNote(1_000_000n, blindingOf(0x05))]).unwrap();

    expect(statement.air).toBe(JSON.parse(airIds()).transfer.n2);
    expect(statement.air).toBe("orbinum/transfer/v1-n2");
    expect(statement.fee).toBe("2000");
    expect(statement.asset).toBe(ASSET);
    expect(statement.roots[0]).toBe(noteTreeRoot(tree).unwrap());
    expect(statement.commitments).toEqual([
      noteCommitment("700000", ASSET, receiverOwner, blindingOf(0x06)),
      noteCommitment("298000", ASSET, sender.owner, blindingOf(0x07)),
    ]);
  });

  it("binds the memo hash to the chain, the pool and both memos", () => {
    const { statement } = provePrivateSend(parameters()).unwrap();

    expect(`0x${statement.memoHash}`).toBe(viemMemoHash(POOL_A, CHAIN_ID));
    expect(privateSendMemoHash({ chainId: CHAIN_ID, pool: POOL_A, memos: MEMOS }).unwrap()).toBe(
      viemMemoHash(POOL_A, CHAIN_ID),
    );
  });

  it("pads one input and one output with value-0 dummy notes", () => {
    const blinding = blindingOf(0x05);
    const tree = noteTree([senderNote(1_000_000n, blinding)]).unwrap();
    const { proof, statement } = provePrivateSend(
      parameters({
        outputs: [{ value: 998_000n, owner: receiverOwner, blinding: blindingOf(0x06) }],
        inputs: [{ value: 1_000_000n, blinding, path: noteTreePath(tree, 0).unwrap() }],
      }),
    ).unwrap();

    expect(statement.nullifiers).toHaveLength(2);
    expect(new Set(statement.nullifiers).size).toBe(2);
    expect(statement.commitments).toHaveLength(2);
    expect(statement.commitments[0]).toBe(
      noteCommitment("998000", ASSET, receiverOwner, blindingOf(0x06)),
    );
    expect(libraryAccepts(JSON.stringify(statement), proof)).toBe(true);
  });

  it("spends 2 notes", () => {
    const leaves = [senderNote(600_000n, blindingOf(0x08)), senderNote(500_000n, blindingOf(0x09))];
    const tree = noteTree(leaves).unwrap();
    const { proof, statement } = provePrivateSend(
      parameters({
        inputs: [
          { value: 600_000n, blinding: blindingOf(0x08), path: noteTreePath(tree, 0).unwrap() },
          { value: 500_000n, blinding: blindingOf(0x09), path: noteTreePath(tree, 1).unwrap() },
        ],
        outputs: [{ value: 1_098_000n, owner: receiverOwner, blinding: blindingOf(0x06) }],
      }),
    ).unwrap();

    expect(statement.roots).toEqual([noteTreeRoot(tree).unwrap(), noteTreeRoot(tree).unwrap()]);
    expect(libraryAccepts(JSON.stringify(statement), proof)).toBe(true);
  });
});

describe("a proof for one pool", () => {
  it("does not verify with another pool", () => {
    const { proof, statement } = provePrivateSend(parameters()).unwrap();
    const forPoolB = privateSendMemoHash({
      chainId: CHAIN_ID,
      pool: POOL_B,
      memos: MEMOS,
    }).unwrap();

    const result = verifyPrivateSend({
      chainId: CHAIN_ID,
      pool: POOL_B,
      memos: MEMOS,
      statement,
      proof,
    });

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidTransferProofError",
      reason: "proof",
    });
    expect(
      libraryAccepts(JSON.stringify({ ...statement, memoHash: forPoolB.slice(2) }), proof),
    ).toBe(false);
  });

  it("does not verify on another chain", () => {
    const { proof, statement } = provePrivateSend(parameters()).unwrap();

    const result = verifyPrivateSend({
      chainId: 196n,
      pool: POOL_A,
      memos: MEMOS,
      statement,
      proof,
    });

    expect(result.isErr() && result.error).toMatchObject({ _tag: "InvalidTransferProofError" });
  });

  it("does not verify with other memos", () => {
    const { proof, statement } = provePrivateSend(parameters()).unwrap();
    const memos = [MEMOS[1], MEMOS[0]] as const;

    const result = verifyPrivateSend({ chainId: CHAIN_ID, pool: POOL_A, memos, statement, proof });

    expect(result.isErr() && result.error).toMatchObject({ _tag: "InvalidTransferProofError" });
  });

  it("verifies with its own pool, chain and memos", () => {
    const { proof, statement } = provePrivateSend(parameters()).unwrap();

    const result = verifyPrivateSend({
      chainId: CHAIN_ID,
      pool: POOL_A,
      memos: MEMOS,
      statement,
      proof,
    });

    expect(result.unwrap()).toEqual(statement);
    expect(libraryAccepts(JSON.stringify(statement), proof)).toBe(true);
  });
});

describe("provePrivateSend with bad input", () => {
  it("gives a ValueNotConservedError when the inputs are not the outputs and the fee", () => {
    const result = provePrivateSend(parameters({ fee: 1000n }));

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "ValueNotConservedError",
      inputTotal: 1_000_000n,
      outputTotal: 998_000n,
      fee: 1000n,
    });
  });

  it.each([
    ["inputs", { inputs: [] }],
    ["outputs", { outputs: [] }],
    ["asset", { asset: 0x7f_00_00_01 }],
    ["fee", { fee: -1n }],
    ["spendingKey", { spendingKey: "ff".repeat(48) }],
  ] as const)("gives an InvalidPrivateSendError for a bad %s", (field, override) => {
    const result = provePrivateSend(parameters(override));

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidPrivateSendError",
      field,
    });
  });

  it("gives an InvalidPrivateSendError for 3 inputs", () => {
    const input = parameters();
    const note = input.inputs[0];
    const result = provePrivateSend({
      ...input,
      inputs: note === undefined ? [] : [note, note, note],
    });

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidPrivateSendError",
      field: "inputs",
    });
  });

  it("gives a TransferProveError when the library refuses the witness", () => {
    const input = parameters();
    const note = input.inputs[0];
    const result = provePrivateSend({
      ...input,
      inputs: note === undefined ? [] : [note, note],
      outputs: [{ value: 1_998_000n, owner: receiverOwner, blinding: blindingOf(0x06) }],
    });

    expect(result.isErr() && result.error).toMatchObject({ _tag: "TransferProveError" });
  });
});

describe("provePrivateSend with a bad pool address", () => {
  it("gives an InvalidPrivateSendError for the pool", () => {
    const result = provePrivateSend(parameters({ pool: "0x1234" }));

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidPrivateSendError",
      field: "pool",
    });
  });
});

describe("proverEntropy", () => {
  it("stops when the random source gives too few bytes", () => {
    expect(() => proverEntropy((length) => new Uint8Array(length - 1))).toThrow(
      "The random source gave 63 bytes for the prover entropy, but the prover entropy needs 64 bytes.",
    );
  });
});
