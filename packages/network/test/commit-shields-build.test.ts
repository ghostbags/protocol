import { readFileSync } from "node:fs";
import { parseCommitShieldsVectors, resultDigest } from "@ghostbags/crypto";
import type { CommitShieldsVector, SignedResultFields } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Hex } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  addPoolLogs,
  buildCommitShields,
  ChainReadError,
  commitShieldsRequest,
  emptyNoteIndex,
  emptyPoolView,
  libraryVerifyProof,
  loadCryptoLibrary,
  poolResultServices,
  shieldsToCommit,
} from "../src/index.ts";
import type {
  CommitteeResult,
  PoolLog,
  PoolState,
  PoolView,
  TransactChain,
  TransactDeps,
} from "../src/index.ts";

const VECTORS = new URL("../../../vectors/commit-shields.json", import.meta.url);
const POOL: Hex = "0x5eed0000000000000000000000000000000000b1";
const TX: Hex = `0x${"ab".repeat(32)}`;

const vectors = (): ReadonlyArray<CommitShieldsVector> =>
  parseCommitShieldsVectors(readFileSync(VECTORS, "utf8")).match({
    ok: (read) => read,
    err: (error) => expect.fail(error.message),
  });

const vectorAt = (index: number): CommitShieldsVector =>
  vectors()[index] ?? expect.fail(`No commit-shields vector ${index}`);

const queuedLogs = (): ReadonlyArray<PoolLog> =>
  vectors()
    .flatMap((vector) => vector.shields)
    .map((shield) => ({
      kind: "queued",
      shieldId: BigInt(shield.shieldId),
      asset: shield.asset,
      netAmount: BigInt(shield.netAmount),
      hiddenOwner: shield.hiddenOwner,
      memo: shield.memo,
    }));

const approved = (...ids: ReadonlyArray<bigint>): ReadonlyArray<PoolLog> =>
  ids.map((shieldId) => ({ kind: "approved", shieldId }));

const committedLogs = (vector: CommitShieldsVector): ReadonlyArray<PoolLog> => [
  ...vector.shields.map((shield): PoolLog => ({
    kind: "committed",
    shieldId: BigInt(shield.shieldId),
  })),
  {
    kind: "notes",
    notes: {
      firstLeafIndex: BigInt(vector.firstLeafIndex),
      commitments: vector.commitments,
      memos: vector.shields.map((shield) => shield.memo),
      newRoot: vector.newRoot,
      blockNumber: 10n,
      transactionHash: TX,
    },
  },
];

const startView = (): PoolView =>
  emptyNoteIndex().match({
    ok: emptyPoolView,
    err: (error) => expect.fail(error.message),
  });

const viewWith = (logs: ReadonlyArray<PoolLog>): PoolView => addPoolLogs(startView(), logs);

const chainAt = (state: PoolState) => () => Promise.resolve(Result.ok(state));

const depsFor = (view: PoolView, state: PoolState) => ({
  chainId: 31_337n,
  pool: POOL,
  view: () => view,
  readState: chainAt(state),
});

beforeAll(async () => {
  (await loadCryptoLibrary()).unwrap();
});

describe("the pool view of a verifier node", () => {
  it("lists the approved shields that are not notes yet, in ID order", () => {
    const view = viewWith([...queuedLogs(), ...approved(3n, 1n)]);

    expect(shieldsToCommit(view, 10)).toEqual([1n, 3n]);
    expect(shieldsToCommit(view, 1)).toEqual([1n]);
  });

  it("drops a shield from the list when it is committed", () => {
    const view = viewWith([
      ...queuedLogs(),
      ...approved(1n, 2n, 3n),
      ...committedLogs(vectorAt(0)),
    ]);

    expect(shieldsToCommit(view, 10)).toEqual([3n]);
    expect(view.notes.status).toBe("synced");
    expect(view.notes.root).toBe(vectorAt(0).newRoot);
  });
});

describe("buildCommitShields", () => {
  it("builds the commitShields result of the vectors from the pool logs and the chain state", async () => {
    const first = vectorAt(0);
    const view = viewWith([...queuedLogs(), ...approved(1n, 2n)]);

    const built = await buildCommitShields(depsFor(view, { nonce: 0n, root: first.oldRoot }))(
      commitShieldsRequest([1n, 2n]),
    );

    const fields = built.unwrap();
    expect(fields).toMatchObject({
      kind: "commitShields",
      proofHash: first.proofHash,
      publicData: first.publicData,
      oldRoot: first.oldRoot,
      newRoot: first.newRoot,
      nonce: 0n,
    });
    expect(resultDigest(fields).unwrap()).toBe(first.digest);
  });

  it("adds the leaves after the notes that the pool already committed", async () => {
    const second = vectorAt(1);
    const view = viewWith([
      ...queuedLogs(),
      ...approved(1n, 2n, 3n),
      ...committedLogs(vectorAt(0)),
    ]);

    const built = await buildCommitShields(depsFor(view, { nonce: 1n, root: second.oldRoot }))(
      commitShieldsRequest([3n]),
    );

    expect(resultDigest(built.unwrap()).unwrap()).toBe(second.digest);
  });

  it.each([
    ["a shield that is not approved", [1n, 2n], approved(1n)],
    ["a shield that is committed", [1n], [...approved(1n, 2n, 3n), ...committedLogs(vectorAt(0))]],
    ["a shield that the node has not seen", [4n], approved(1n)],
  ] as const)("refuses %s", async (_name, ids, logs) => {
    const view = viewWith([...queuedLogs(), ...logs]);

    const built = await buildCommitShields(depsFor(view, { nonce: 0n, root: view.notes.root }))(
      commitShieldsRequest(ids),
    );

    expect(built.isErr() && built.error._tag).toBe("ResultBuildError");
  });

  it("refuses to build while its view of the pool is behind the chain root", async () => {
    const view = viewWith([...queuedLogs(), ...approved(1n, 2n, 3n)]);

    const built = await buildCommitShields(depsFor(view, { nonce: 1n, root: vectorAt(0).newRoot }))(
      commitShieldsRequest([3n]),
    );

    expect(built.isErr() && built.error.message).toContain("has not read the Pool logs");
  });

  it("refuses an input that is not an ascending list of shield IDs", async () => {
    const view = viewWith([...queuedLogs(), ...approved(1n, 2n)]);
    const build = buildCommitShields(depsFor(view, { nonce: 0n, root: view.notes.root }));

    const inputs = [{}, { shieldIds: [] }, { shieldIds: ["2", "1"] }, { shieldIds: ["01"] }, "1"];
    const built = await Promise.all(inputs.map((input) => build({ kind: "commitShields", input })));

    expect(built.map((result) => result.isErr())).toEqual(inputs.map(() => true));
  });

  it("refuses when the chain cannot be read", async () => {
    const view = viewWith([...queuedLogs(), ...approved(1n)]);
    const build = buildCommitShields({
      ...depsFor(view, { nonce: 0n, root: view.notes.root }),
      readState: () =>
        Promise.resolve(Result.err(new ChainReadError({ message: "down", cause: undefined }))),
    });

    const built = await build(commitShieldsRequest([1n]));

    expect(built.isErr() && built.error.message).toBe("down");
  });
});

const committeeResult = (fields: SignedResultFields): CommitteeResult => ({
  fields,
  digest: resultDigest(fields).unwrap(),
  signatures: [],
});

const fields = (): SignedResultFields => ({
  chainId: 31_337n,
  pool: POOL,
  kind: "commitShields",
  proofHash: vectorAt(0).proofHash,
  publicData: vectorAt(0).publicData,
  oldRoot: vectorAt(0).oldRoot,
  newRoot: vectorAt(0).newRoot,
  nonce: 4n,
});

const unreadable = () =>
  Promise.resolve(Result.err(new ChainReadError({ message: "unused", cause: undefined })));

const UNREADABLE_CHAIN: TransactChain = {
  chainId: 31_337n,
  pool: POOL,
  view: unreadable,
  spent: unreadable,
  assetOf: unreadable,
  quoteUnshield: unreadable,
  poolCanPay: unreadable,
};

const TRANSACT: TransactDeps = {
  chain: UNREADABLE_CHAIN,
  networkFee: 2000n,
  maxProofBytes: 262_144,
  verifyProof: libraryVerifyProof,
};

const servicesWith = (nonces: ReadonlyArray<bigint>, landTimeoutMs: number) => {
  let reads = 0;
  let clock = 0;
  const view = startView();
  const services = poolResultServices({
    chainId: 31_337n,
    pool: POOL,
    view: () => view,
    readState: () => {
      const nonce = nonces[Math.min(reads, nonces.length - 1)] ?? 0n;
      reads += 1;
      return Promise.resolve(Result.ok({ nonce, root: view.notes.root }));
    },
    transact: TRANSACT,
    pollMs: 10,
    landTimeoutMs,
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
  });
  return { services, reads: () => reads };
};

describe("poolResultServices", () => {
  it("names the chain and the Pool that the node serves", () => {
    const { services } = servicesWith([1n], 100);
    expect(services.pool).toStrictEqual({ chainId: 31_337n, address: POOL });
  });

  it("lands a result when the pool nonce passes the nonce of the result", async () => {
    const { services, reads } = servicesWith([4n, 4n, 5n], 1000);

    const landed = await services.land(committeeResult(fields()));

    expect(landed.isOk()).toBe(true);
    expect(reads()).toBe(3);
  });

  it("does not land a result whose nonce the pool does not pass in time", async () => {
    const { services } = servicesWith([4n], 50);

    const landed = await services.land(committeeResult(fields()));

    expect(landed.isErr() && landed.error).toMatchObject({
      _tag: "ResultNotLandedError",
      nonce: 4n,
    });
  });

  it("sends a transact request to the transact build", async () => {
    const { services } = servicesWith([0n], 50);

    const built = await services.build({ kind: "transact", input: {} });

    expect(built.isErr() && built.error).toMatchObject({
      kind: "transact",
      cause: { _tag: "VerifyRequestFormatError" },
    });
  });
});
