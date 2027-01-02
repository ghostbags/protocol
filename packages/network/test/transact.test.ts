import { decodeTransactData, noteTree, noteTreeRoot } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Hex } from "viem";
import { keccak256 } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  buildTransact,
  libraryVerifyProof,
  loadCryptoLibrary,
  transactRequest,
} from "../src/index.ts";
import type { ResultRequest, TransactDeps, VerifyProof, PrivateSendRequest } from "../src/index.ts";
import {
  fakeTransactChain,
  makePrivateSends,
  NETWORK_FEE,
  SEND_CHAIN_ID,
  SEND_POOL,
  SEND_TOKEN,
} from "./private-sends.ts";
import type { FakeTransactChain, PrivateSends } from "./private-sends.ts";

let sends: PrivateSends = { tree: { size: 0, levels: [] }, leaves: [], root: "0x", requests: [] };

beforeAll(async () => {
  (await loadCryptoLibrary()).unwrap();
  sends = makePrivateSends([NETWORK_FEE, NETWORK_FEE, 1000n]);
}, 30_000);

const requestAt = (at: number): PrivateSendRequest =>
  sends.requests[at] ?? expect.fail(`No private send ${at}.`);

type Counted = { readonly verifyProof: VerifyProof; readonly calls: () => number };

const countedVerify = (): Counted => {
  let calls = 0;
  return {
    verifyProof: (parameters) => {
      calls += 1;
      return libraryVerifyProof(parameters);
    },
    calls: () => calls,
  };
};

const depsFor = (fake: FakeTransactChain, counted: Counted = countedVerify()): TransactDeps => ({
  chain: fake.chain,
  networkFee: NETWORK_FEE,
  maxProofBytes: 262_144,
  verifyProof: counted.verifyProof,
});

const errorTag = (result: Result<unknown, { readonly cause?: unknown }>): string | undefined => {
  if (Result.isOk(result)) {
    return undefined;
  }
  const cause = result.error.cause;
  return typeof cause === "object" && cause !== null && "_tag" in cause
    ? String(cause._tag)
    : undefined;
};

const bare = (value: string): string => value.replace(/^0x/, "");

describe("the transact result of a private send", () => {
  it("binds the proof hash, the public data, the current root, the new root and the nonce", async () => {
    const fake = fakeTransactChain(sends, { nonce: 7n });
    const request = requestAt(0);
    const built = (await buildTransact(depsFor(fake))(transactRequest(request))).unwrap();
    const expectedTree = noteTree([
      ...(sends.tree.levels[0] ?? expect.fail("No leaves.")),
      ...request.statement.commitments,
    ]).unwrap();
    expect(built.kind).toBe("transact");
    expect(built.chainId).toBe(SEND_CHAIN_ID);
    expect(built.pool).toBe(SEND_POOL);
    expect(built.nonce).toBe(7n);
    expect(built.proofHash).toBe(keccak256(request.proof));
    expect(built.oldRoot).toBe(sends.root);
    expect(built.newRoot).toBe(`0x${noteTreeRoot(expectedTree).unwrap()}`);
    const data = decodeTransactData(built.publicData).unwrap();
    expect(data.nullifiers.map(bare)).toEqual(request.statement.nullifiers);
    expect(data.commitments.map(bare)).toEqual(request.statement.commitments);
    expect(data.roots.map(bare)).toEqual(request.statement.roots);
    expect(data.token).toBe(SEND_TOKEN);
    expect(data.fee).toBe(NETWORK_FEE);
    expect(data.memos).toEqual(request.memos);
  });

  it("checks the STARK proof itself", async () => {
    const counted = countedVerify();
    await buildTransact(depsFor(fakeTransactChain(sends), counted))(transactRequest(requestAt(0)));
    expect(counted.calls()).toBe(1);
  });

  it("refuses a proof with a changed byte after the cheap checks", async () => {
    const request = requestAt(0);
    const at = 1000;
    const flipped = (Number.parseInt(request.proof.slice(2 + at * 2, 4 + at * 2), 16) ^ 1)
      .toString(16)
      .padStart(2, "0");
    const proof: Hex = `0x${request.proof.slice(2, 2 + at * 2)}${flipped}${request.proof.slice(4 + at * 2)}`;
    const built = await buildTransact(depsFor(fakeTransactChain(sends)))(
      transactRequest({ ...request, proof }),
    );
    expect(errorTag(built)).toBe("InvalidProofError");
  });
});

const refusedBeforeStark = async (
  fake: FakeTransactChain,
  request: ResultRequest,
): Promise<string | undefined> => {
  const counted = countedVerify();
  const built = await buildTransact(depsFor(fake, counted))(request);
  expect(counted.calls()).toBe(0);
  return errorTag(built);
};

describe("the cheap checks of a private send", () => {
  it("refuses a spent nullifier before the STARK check", async () => {
    const fake = fakeTransactChain(sends);
    fake.spend(`0x${requestAt(0).statement.nullifiers[0]}`);
    expect(await refusedBeforeStark(fake, transactRequest(requestAt(0)))).toBe(
      "NullifierSpentError",
    );
  });

  it("refuses an unknown root before the STARK check", async () => {
    const other = makePrivateSends([NETWORK_FEE, NETWORK_FEE, NETWORK_FEE, NETWORK_FEE]);
    expect(
      await refusedBeforeStark(
        fakeTransactChain(sends),
        transactRequest(other.requests[0] ?? expect.fail("No send.")),
      ),
    ).toBe("UnknownRootError");
  }, 30_000);

  it("refuses a fee below the Network fee before the STARK check", async () => {
    expect(await refusedBeforeStark(fakeTransactChain(sends), transactRequest(requestAt(2)))).toBe(
      "FeeTooLowError",
    );
  });

  it("refuses memos that the memo hash does not bind", async () => {
    const request = requestAt(0);
    const swapped = transactRequest({ ...request, memos: [request.memos[1], request.memos[0]] });
    expect(await refusedBeforeStark(fakeTransactChain(sends), swapped)).toBe(
      "MemoHashMismatchError",
    );
  });

  it("refuses a token that the Pool does not have for the asset", async () => {
    const request = { ...requestAt(0), token: SEND_POOL };
    expect(await refusedBeforeStark(fakeTransactChain(sends), transactRequest(request))).toBe(
      "UnknownTokenError",
    );
  });

  it("refuses a proof larger than the limit", async () => {
    const counted = countedVerify();
    const built = await buildTransact({
      ...depsFor(fakeTransactChain(sends), counted),
      maxProofBytes: 1000,
    })(transactRequest(requestAt(0)));
    expect(counted.calls()).toBe(0);
    expect(errorTag(built)).toBe("ProofTooLargeError");
  });

  it("refuses a memo that is not a library memo", async () => {
    const request = { ...requestAt(0), memos: ["0x1234", requestAt(0).memos[1]] as const };
    expect(await refusedBeforeStark(fakeTransactChain(sends), transactRequest(request))).toBe(
      "InvalidMemoError",
    );
  });

  it("refuses an input that is not a verify request", async () => {
    expect(
      await refusedBeforeStark(fakeTransactChain(sends), { kind: "transact", input: { proof: 1 } }),
    ).toBe("VerifyRequestFormatError");
  });

  it("reports a chain that does not answer", async () => {
    const fake = fakeTransactChain(sends);
    fake.breakReads(true);
    expect(await refusedBeforeStark(fake, transactRequest(requestAt(0)))).toBe("ChainReadError");
  });
});
