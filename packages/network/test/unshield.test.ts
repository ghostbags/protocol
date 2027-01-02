import { appendLeaves, decodeUnshieldData, noteTreeRoot } from "@ghostbags/crypto";
import { Result } from "better-result";
import { keccak256 } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  buildTransact,
  decodeVerifyRequest,
  libraryVerifyProof,
  libraryVerifyUnshieldProof,
  loadCryptoLibrary,
  transactRequest,
  verifyRequestInput,
} from "../src/index.ts";
import type {
  ResultRequest,
  TransactDeps,
  UnshieldRequest,
  VerifyUnshieldProof,
} from "../src/index.ts";
import {
  APP_FEE_RECIPIENT,
  fakeTransactChain,
  makePrivateSends,
  NETWORK_FEE,
  PROTOCOL_FEE_RECIPIENT,
  SEND_POOL,
  SEND_TOKEN,
} from "./private-sends.ts";
import type { FakeTransactChain, PrivateSends } from "./private-sends.ts";
import { NOTE_VALUE, UNSHIELD_RECIPIENT, unshieldFrom } from "./unshields.ts";

let sends: PrivateSends = { tree: { size: 0, levels: [] }, leaves: [], root: "0x", requests: [] };
let partial: UnshieldRequest | undefined;
let whole: UnshieldRequest | undefined;

beforeAll(async () => {
  (await loadCryptoLibrary()).unwrap();
  sends = makePrivateSends([NETWORK_FEE, NETWORK_FEE]);
  partial = unshieldFrom(sends.tree, 0);
  whole = unshieldFrom(sends.tree, 1, { amount: NOTE_VALUE - NETWORK_FEE, appId: 0n });
}, 30_000);

const partialUnshield = (): UnshieldRequest => partial ?? expect.fail("No unshield.");

const wholeUnshield = (): UnshieldRequest => whole ?? expect.fail("No whole-note unshield.");

type Counted = { readonly verifyUnshieldProof: VerifyUnshieldProof; readonly calls: () => number };

const countedVerify = (): Counted => {
  let calls = 0;
  return {
    verifyUnshieldProof: (parameters) => {
      calls += 1;
      return libraryVerifyUnshieldProof(parameters);
    },
    calls: () => calls,
  };
};

const depsFor = (fake: FakeTransactChain, counted: Counted = countedVerify()): TransactDeps => ({
  chain: fake.chain,
  networkFee: NETWORK_FEE,
  maxProofBytes: 262_144,
  verifyProof: libraryVerifyProof,
  verifyUnshieldProof: counted.verifyUnshieldProof,
});

const causeTag = (result: Result<unknown, { readonly cause?: unknown }>): string | undefined => {
  if (Result.isOk(result)) {
    return undefined;
  }
  const cause = result.error.cause;
  return typeof cause === "object" && cause !== null && "_tag" in cause
    ? String(cause._tag)
    : undefined;
};

const refusedBeforeStark = async (
  fake: FakeTransactChain,
  request: ResultRequest,
): Promise<string | undefined> => {
  const counted = countedVerify();
  const built = await buildTransact(depsFor(fake, counted))(request);
  expect(counted.calls()).toBe(0);
  return causeTag(built);
};

describe("the transact result of an unshield", () => {
  it("binds the proof hash, the unshield public data, the current root, the root with the change note and the nonce", async () => {
    const fake = fakeTransactChain(sends, { nonce: 4n });
    const request = partialUnshield();

    const built = (await buildTransact(depsFor(fake))(transactRequest(request))).unwrap();

    const changeCommitment = request.statement.changeCommitment ?? expect.fail("No change note.");
    const withChange = appendLeaves(sends.tree, [changeCommitment]).andThen(noteTreeRoot).unwrap();
    expect(built).toMatchObject({
      kind: "transact",
      pool: SEND_POOL,
      nonce: 4n,
      proofHash: keccak256(request.proof),
      oldRoot: sends.root,
      newRoot: `0x${withChange}`,
    });
    expect(decodeUnshieldData(built.publicData).unwrap()).toMatchObject({
      root: `0x${request.statement.root}`,
      nullifier: `0x${request.statement.nullifier}`,
      amount: 600_000n,
      fee: NETWORK_FEE,
      token: SEND_TOKEN,
      recipient: UNSHIELD_RECIPIENT,
      appId: 1n,
      maxAppFeeBps: 30,
      changeCommitment: `0x${changeCommitment}`,
      changeMemo: request.changeMemo,
    });
  });

  it("keeps the current root when the whole note leaves", async () => {
    const built = (
      await buildTransact(depsFor(fakeTransactChain(sends)))(transactRequest(wholeUnshield()))
    ).unwrap();

    expect(built.newRoot).toBe(sends.root);
    expect(decodeUnshieldData(built.publicData).unwrap()).toMatchObject({
      appId: 0n,
      changeCommitment: "0x",
      changeMemo: "0x",
    });
  });

  it("checks that the Pool can pay the Protocol fee, the App fee and the recipient", async () => {
    const fake = fakeTransactChain(sends);

    await buildTransact(depsFor(fake))(transactRequest(partialUnshield()));

    expect(fake.transfersChecked()).toEqual([
      { token: SEND_TOKEN, to: PROTOCOL_FEE_RECIPIENT, amount: 600n },
      { token: SEND_TOKEN, to: APP_FEE_RECIPIENT, amount: 1200n },
      { token: SEND_TOKEN, to: UNSHIELD_RECIPIENT, amount: 598_200n },
    ]);
  });

  it("runs the STARK check once", async () => {
    const counted = countedVerify();

    await buildTransact(depsFor(fakeTransactChain(sends), counted))(
      transactRequest(partialUnshield()),
    );

    expect(counted.calls()).toBe(1);
  });

  it("sends the same request through the wire format", () => {
    const request = partialUnshield();
    const text = JSON.stringify(verifyRequestInput(request));
    const wire: unknown = JSON.parse(text);

    expect(decodeVerifyRequest(wire).unwrap()).toEqual(request);
  });
});

describe("an unshield that a node refuses before the STARK check", () => {
  it("has an App fee above its max App fee", async () => {
    const fake = fakeTransactChain(sends);
    fake.setAppFee(1n, 31);

    expect(await refusedBeforeStark(fake, transactRequest(partialUnshield()))).toBe(
      "AppFeeTooHighError",
    );
  });

  it.each([
    ["app ID", { appId: 2n }],
    ["max App fee", { maxAppFeeBps: 100 }],
  ] as const)("has a changed %s", async (_, override) => {
    const request = { ...partialUnshield(), ...override };

    expect(await refusedBeforeStark(fakeTransactChain(sends), transactRequest(request))).toBe(
      "MemoHashMismatchError",
    );
  });

  it("spends a spent note", async () => {
    const fake = fakeTransactChain(sends);
    fake.spend(`0x${partialUnshield().statement.nullifier}`);

    expect(await refusedBeforeStark(fake, transactRequest(partialUnshield()))).toBe(
      "NullifierSpentError",
    );
  });

  it("pays a recipient that the token refuses", async () => {
    const fake = fakeTransactChain(sends);
    fake.refuseTransfersTo(UNSHIELD_RECIPIENT);

    expect(await refusedBeforeStark(fake, transactRequest(partialUnshield()))).toBe(
      "TokenTransferRefusedError",
    );
  });

  it("has a Network fee below the node minimum", async () => {
    const low = unshieldFrom(sends.tree, 0, { fee: 1000n });

    expect(await refusedBeforeStark(fakeTransactChain(sends), transactRequest(low))).toBe(
      "FeeTooLowError",
    );
  });

  it("has a change note and no change memo", async () => {
    const request = { ...partialUnshield(), changeMemo: "0x" } as const;

    expect(await refusedBeforeStark(fakeTransactChain(sends), transactRequest(request))).toBe(
      "InvalidMemoError",
    );
  });

  it("has a recipient word that is not a left-padded address", async () => {
    const request = partialUnshield();
    const changed = {
      ...request,
      statement: { ...request.statement, recipient: "ff".repeat(32) },
    };

    expect(await refusedBeforeStark(fakeTransactChain(sends), transactRequest(changed))).toBe(
      "VerifyRequestFormatError",
    );
  });

  it("cannot read the chain", async () => {
    const fake = fakeTransactChain(sends);
    fake.breakReads(true);

    expect(await refusedBeforeStark(fake, transactRequest(partialUnshield()))).toBe(
      "ChainReadError",
    );
  });
});

describe("an unshield that fails the STARK check", () => {
  it("has a changed recipient", async () => {
    const request = partialUnshield();
    const changed = {
      ...request,
      statement: { ...request.statement, recipient: `${"00".repeat(12)}${"11".repeat(20)}` },
    };

    const built = await buildTransact(depsFor(fakeTransactChain(sends)))(transactRequest(changed));

    expect(causeTag(built)).toBe("InvalidProofError");
  });
});
