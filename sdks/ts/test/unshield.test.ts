import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  EMPTY_NOTE_FRONTIER,
  isUnshieldStatement,
  noteNullifier,
  noteTree,
  noteTreeRoot,
  sealShieldNote,
  verifyUnshield,
} from "@ghostbags/crypto";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionResult,
  getAddress,
  hexToBytes,
  keccak256,
  parseAbi,
  toHex,
} from "viem";
import type { Hex } from "viem";
import type { UnshieldStatement } from "@ghostbags/crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { prepareUnshield, submitUnshield } from "../src/actions/index.ts";
import type { UnshieldPlan, UnshieldStatus } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import {
  createGhostClient,
  custom,
  http,
  isGhostBagsError,
  loadCrypto,
  openBag,
  workerProver,
} from "../src/index.ts";
import type { Bag, BagNote, BagState, Fetch, GhostBagsError } from "../src/index.ts";

const POOL = getAddress("0x5eed00000000000000000000000000000000a001");
const TOKEN = getAddress("0x00000000000000000000000000000000000000a1");
const RECIPIENT = getAddress("0x00000000000000000000000000000000000f4e5d");
const TREASURY = getAddress("0x00000000000000000000000000000000000fee01");
const APP_RECIPIENT = getAddress("0x00000000000000000000000000000000000fee02");
const INDEXER = "https://indexer.example";
const VERIFIER = "https://verifier.example";
const TX_HASH: Hex = `0x${"ab".repeat(32)}`;
const LANDED_TX: Hex = `0x${"cd".repeat(32)}`;
const BLOCK = 500n;

const chainAbi = parseAbi([
  "function isRecentRoot(bytes root) view returns (bool)",
  "function quoteUnshield(address token, uint256 amount, uint256 appId) view returns ((uint16 protocolFeeBps, uint16 appFeeBps, uint256 protocolFee, uint256 appFee, uint256 netAmount, address protocolFeeRecipient, address appFeeRecipient))",
]);

const unshieldedEvent = parseAbi([
  "event Unshielded(bytes32 indexed nullifierHash, address indexed recipient, address indexed token, uint256 amount, uint256 netAmount)",
]);

const chainWithPool: GhostChain = {
  ...xLayerTestnet,
  contracts: {
    multicall3: xLayerTestnet.contracts.multicall3,
    ghostPool: { address: POOL, blockCreated: 400 },
  },
};

type Leaf = { readonly commitment: string; readonly memo: Hex };

type Setup = {
  readonly bag: Bag;
  readonly leaves: ReadonlyArray<Leaf>;
  readonly state: BagState;
};

const blindingOf = (byte: number): string => byte.toString(16).padStart(2, "0").repeat(48);

const setupOf = (values: ReadonlyArray<bigint>): Setup => {
  const bag = openBag(new Uint8Array(32).fill(0x03));
  const leaves = values.map((value, at) =>
    sealShieldNote({ bag, asset: 1, value, messageNumber: at + 1, blinding: blindingOf(0x10 + at) })
      .map((note) => ({ commitment: note.commitment, memo: note.memo }))
      .unwrap(),
  );
  const notes = leaves.map((leaf, at): BagNote => ({
    leafIndex: at,
    commitment: `0x${leaf.commitment}`,
    nullifier: `0x${noteNullifier(leaf.commitment, bag.spendingKey).unwrap()}`,
    token: TOKEN,
    asset: 1,
    value: values[at] ?? 0n,
    blinding: blindingOf(0x10 + at),
    channel: "self",
    messageNumber: at + 1,
    blockNumber: 450n,
    transactionHash: TX_HASH,
    spent: false,
  }));
  const state: BagState = {
    chainId: chainWithPool.id,
    pool: POOL,
    owner: bag.owner,
    tree: EMPTY_NOTE_FRONTIER,
    root: "0x",
    channels: {
      self: { nextMessage: leaves.length + 1 },
      inbound: [],
      outbound: [],
      nextOutgoingIndex: 0,
    },
    tokens: [{ token: TOKEN, asset: 1 }],
    notes,
  };
  return { bag, leaves, state };
};

const rootOf = (leaves: ReadonlyArray<Leaf>): string =>
  noteTree(leaves.map((leaf) => leaf.commitment))
    .andThen(noteTreeRoot)
    .unwrap();

type ChainOptions = {
  readonly appFeeBps?: number;
  readonly landedNullifier?: () => string | undefined;
};

type RpcCall = { readonly method: string; readonly params?: unknown };

const callData = (params: unknown): Hex => {
  const [call]: ReadonlyArray<unknown> = Array.isArray(params) ? params : [];
  return typeof call === "object" &&
    call !== null &&
    "data" in call &&
    typeof call.data === "string"
    ? `0x${call.data.slice(2)}`
    : expect.fail("eth_call without data");
};

const feeOf = (amount: bigint, bps: number): bigint => (amount * BigInt(bps)) / 10_000n;

const answerCall = (leaves: ReadonlyArray<Leaf>, options: ChainOptions, data: Hex): Hex => {
  const call = decodeFunctionData({ abi: chainAbi, data });
  switch (call.functionName) {
    case "isRecentRoot":
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "isRecentRoot",
        result: call.args[0].slice(2) === rootOf(leaves),
      });
    case "quoteUnshield": {
      const [, amount, appId] = call.args;
      const appFeeBps = appId === 0n ? 0 : (options.appFeeBps ?? 20);
      const protocolFee = feeOf(amount, 10);
      const appFee = feeOf(amount, appFeeBps);
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "quoteUnshield",
        result: {
          protocolFeeBps: 10,
          appFeeBps,
          protocolFee,
          appFee,
          netAmount: amount - protocolFee - appFee,
          protocolFeeRecipient: TREASURY,
          appFeeRecipient: APP_RECIPIENT,
        },
      });
    }
    default: {
      const unreachable: never = call;
      return unreachable;
    }
  }
};

const unshieldedLog = (nullifier: string) => ({
  address: POOL,
  topics: encodeEventTopics({
    abi: unshieldedEvent,
    eventName: "Unshielded",
    args: { nullifierHash: keccak256(`0x${nullifier}`), recipient: RECIPIENT, token: TOKEN },
  }),
  data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [600_000n, 598_200n]),
  blockNumber: toHex(BLOCK + 2n),
  blockHash: `0x${"11".repeat(32)}`,
  transactionHash: LANDED_TX,
  transactionIndex: "0x0",
  logIndex: "0x0",
  removed: false,
});

const isUnshieldedFilter = (params: unknown): boolean => {
  const [filter]: ReadonlyArray<unknown> = Array.isArray(params) ? params : [];
  return (
    typeof filter === "object" &&
    filter !== null &&
    "topics" in filter &&
    Array.isArray(filter.topics) &&
    filter.topics[0] === encodeEventTopics({ abi: unshieldedEvent, eventName: "Unshielded" })[0]
  );
};

type RpcAnswer = Hex | ReadonlyArray<ReturnType<typeof unshieldedLog>>;

const chainTransport = (leaves: ReadonlyArray<Leaf>, options: ChainOptions = {}) =>
  custom({
    request: ({ method, params }: RpcCall): Promise<RpcAnswer> => {
      switch (method) {
        case "eth_call":
          return Promise.resolve(answerCall(leaves, options, callData(params)));
        case "eth_blockNumber":
          return Promise.resolve(toHex(BLOCK));
        case "eth_chainId":
          return Promise.resolve(toHex(chainWithPool.id));
        case "eth_getLogs": {
          const landed = options.landedNullifier?.();
          return Promise.resolve(
            isUnshieldedFilter(params) && landed !== undefined ? [unshieldedLog(landed)] : [],
          );
        }
        default:
          return Promise.reject(new Error(`unexpected ${method}`));
      }
    },
  });

const NO_SHIELD_MEMOS = { from: "1", shieldCount: "0", next: null, memos: [] };

const indexerFor = (leaves: ReadonlyArray<Leaf>) => {
  const fetch: Fetch = async (input) =>
    new URL(String(input)).pathname === "/shield-memos"
      ? Response.json(NO_SHIELD_MEMOS)
      : Response.json({
          from: 0,
          noteCount: leaves.length,
          root: `0x${rootOf(leaves)}`,
          next: null,
          notes: leaves.map((leaf, leafIndex) => ({
            leafIndex,
            commitment: `0x${leaf.commitment}`,
            memo: leaf.memo,
            blockNumber: "450",
            transactionHash: TX_HASH,
          })),
        });
  return http(INDEXER, { fetch });
};

type Verifier = {
  readonly fetch: Fetch;
  readonly posted: () => number;
  readonly verifiedNullifier: () => string | undefined;
};

type VerifyBody = {
  readonly proof: Hex;
  readonly statement: UnshieldStatement;
  readonly token: string;
  readonly appId: string;
  readonly maxAppFeeBps: number;
  readonly changeMemo: Hex;
};

const isHexText = (value: unknown): value is Hex =>
  typeof value === "string" && value.startsWith("0x");

const verifyBodyOf = (text: string): VerifyBody | undefined => {
  const body: unknown = JSON.parse(text);
  return typeof body === "object" &&
    body !== null &&
    "proof" in body &&
    isHexText(body.proof) &&
    "statement" in body &&
    isUnshieldStatement(body.statement) &&
    "token" in body &&
    typeof body.token === "string" &&
    "appId" in body &&
    typeof body.appId === "string" &&
    "maxAppFeeBps" in body &&
    typeof body.maxAppFeeBps === "number" &&
    "changeMemo" in body &&
    isHexText(body.changeMemo)
    ? {
        proof: body.proof,
        statement: body.statement,
        token: body.token,
        appId: body.appId,
        maxAppFeeBps: body.maxAppFeeBps,
        changeMemo: body.changeMemo,
      }
    : undefined;
};

type VerifierOptions = {
  readonly refusal?: string;
  readonly networkFee?: bigint;
};

const NONCE = "3";

const statusBody = (status: "signed" | "landed") => ({
  proofHash: "0x",
  status,
  result: { fields: { kind: "transact", nonce: NONCE } },
});

const acceptingVerifier = (options: VerifierOptions = {}): Verifier => {
  let posted = 0;
  let verified: string | undefined;
  const fetch: Fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/network-fee") {
      return Response.json({ networkFee: (options.networkFee ?? 2000n).toString() });
    }
    if (url.pathname === "/verify") {
      posted += 1;
      if (options.refusal !== undefined) {
        return Response.json({ error: options.refusal, message: "refused" }, { status: 422 });
      }
      const body = verifyBodyOf(typeof init?.body === "string" ? init.body : "null");
      if (body === undefined) {
        return Response.json({ error: "BadRequest", message: "no statement" }, { status: 400 });
      }
      const checked = verifyUnshield({
        chainId: BigInt(chainWithPool.id),
        pool: POOL,
        appId: BigInt(body.appId),
        maxAppFeeBps: body.maxAppFeeBps,
        token: getAddress(body.token),
        changeMemo: hexToBytes(body.changeMemo),
        statement: body.statement,
        proof: hexToBytes(body.proof),
      });
      if (checked.isErr()) {
        return Response.json({ error: "InvalidProof", message: "bad" }, { status: 422 });
      }
      verified = body.statement.nullifier;
      return Response.json(statusBody("signed"));
    }
    return Response.json(statusBody("landed"));
  };
  return { fetch, posted: () => posted, verifiedNullifier: () => verified };
};

type ClientOptions = ChainOptions & {
  readonly verifier?: Verifier | false;
  readonly indexer?: boolean;
};

const clientOf = (setup: Setup, options: ClientOptions = {}) => {
  const verifier = options.verifier ?? acceptingVerifier();
  return createGhostClient({
    chain: chainWithPool,
    appId: 1,
    transport: chainTransport(setup.leaves, {
      ...(options.appFeeBps === undefined ? null : { appFeeBps: options.appFeeBps }),
      ...(verifier === false ? null : { landedNullifier: verifier.verifiedNullifier }),
    }),
    ...(options.indexer === false ? null : { indexer: indexerFor(setup.leaves) }),
    ...(verifier === false ? null : { verifiers: http(VERIFIER, { fetch: verifier.fetch }) }),
    sleep: () => Promise.resolve(),
  });
};

const rejectionOf = <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

beforeAll(async () => {
  const require = createRequire(import.meta.url);
  await loadCrypto({
    wasm: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")),
  });
});

const planFor = (
  setup: Setup,
  amount = 600_000n,
  options: ClientOptions = {},
): Promise<UnshieldPlan> =>
  prepareUnshield(clientOf(setup, options), {
    bag: setup.bag,
    state: setup.state,
    token: TOKEN,
    amount,
    recipient: RECIPIENT,
  });

describe("prepareUnshield", () => {
  it("picks the smallest note that holds the amount and the Network fee and shows every fee", async () => {
    const setup = setupOf([2_000_000n, 1_000_000n, 100_000n]);

    const plan = await planFor(setup);

    expect(plan).toMatchObject({
      status: "ready",
      merges: [],
      mergeFees: 0n,
      pool: POOL,
      token: TOKEN,
      appId: 1,
      recipient: RECIPIENT,
      amount: 600_000n,
      networkFee: 2000n,
      protocolFeeBps: 10,
      appFeeBps: 20,
      maxAppFeeBps: 20,
      protocolFee: 600n,
      appFee: 1200n,
      netAmount: 598_200n,
      total: 602_000n,
      root: `0x${rootOf(setup.leaves)}`,
    });
    expect(plan.status === "ready" ? [plan.note.leafIndex, plan.path.length] : []).toStrictEqual([
      1, 20,
    ]);
    expect(plan.change?.value).toBe(398_000n);
    expect(plan.change?.messageNumber).toBe(4);
    expect(plan.change?.memo).toHaveLength(2 + 101 * 2);
    expect(plan.state.channels.self.nextMessage).toBe(5);
  });

  it("takes the Network fee from the verifier nodes", async () => {
    const setup = setupOf([1_000_000n]);

    const plan = await planFor(setup, 600_000n, {
      verifier: acceptingVerifier({ networkFee: 2500n }),
    });

    expect(plan).toMatchObject({ networkFee: 2500n, total: 602_500n });
    expect(plan.change?.value).toBe(397_500n);
  });

  it("numbers the change note from the next self-channel number of the state, after the change of a send", async () => {
    const setup = setupOf([1_000_000n]);
    const afterSend: Setup = {
      ...setup,
      state: {
        ...setup.state,
        channels: { ...setup.state.channels, self: { nextMessage: 9 } },
      },
    };

    const plan = await planFor(afterSend);

    expect(plan.change?.messageNumber).toBe(9);
    expect(plan.state.channels.self.nextMessage).toBe(10);
  });

  it("has no change note when the whole note leaves", async () => {
    const setup = setupOf([602_000n]);

    const plan = await planFor(setup);

    expect(plan.change).toBeUndefined();
    expect(plan.state.channels.self).toStrictEqual(setup.state.channels.self);
  });

  it("plans 2 merges for notes of 10, 20 and 15 before an unshield of 40 and shows the 3 fees", async () => {
    const setup = setupOf([10_000_000n, 20_000_000n, 15_000_000n]);

    const plan = await planFor(setup, 40_000_000n);

    expect(plan.status).toBe("merge-first");
    expect(plan.merges.map((merge) => [merge.value, merge.fee])).toStrictEqual([
      [34_998_000n, 2000n],
      [44_996_000n, 2000n],
    ]);
    expect(plan.merges[0]?.inputs).toMatchObject([
      { source: "note", note: { value: 20_000_000n } },
      { source: "note", note: { value: 15_000_000n } },
    ]);
    expect(plan.merges[1]?.inputs).toMatchObject([
      { source: "merge", merge: 0 },
      { source: "note", note: { value: 10_000_000n } },
    ]);
    expect(plan).toMatchObject({
      networkFee: 2000n,
      mergeFees: 4000n,
      protocolFee: 40_000n,
      appFee: 80_000n,
      netAmount: 39_880_000n,
      total: 40_006_000n,
    });
    expect(plan.change?.value).toBe(4_994_000n);
  });

  it("rejects with an InsufficientBalanceError when the notes do not hold the amount and every Network fee", async () => {
    const setup = setupOf([500_000n, 100_000n]);

    const error = await rejectionOf(() => planFor(setup));

    expect(error).toMatchObject({
      _tag: "InsufficientBalanceError",
      token: TOKEN,
      required: 604_000n,
      available: 600_000n,
    });
  });

  it("rejects with a NoteTooSmallError when the given note does not hold the amount and the Network fee", async () => {
    const setup = setupOf([500_000n, 300_000n]);

    const error = await rejectionOf(() =>
      prepareUnshield(clientOf(setup), {
        bag: setup.bag,
        state: setup.state,
        token: TOKEN,
        amount: 600_000n,
        recipient: RECIPIENT,
        note: setup.state.notes[0] ?? expect.fail("no note"),
      }),
    );

    expect(error).toMatchObject({
      _tag: "NoteTooSmallError",
      noteValue: 500_000n,
      amount: 600_000n,
      fee: 2000n,
    });
  });

  it("rejects with an InvalidAppFeeError when the max App fee is below the App fee", async () => {
    const setup = setupOf([1_000_000n]);

    const error = await rejectionOf(() =>
      prepareUnshield(clientOf(setup), {
        bag: setup.bag,
        state: setup.state,
        token: TOKEN,
        amount: 600_000n,
        recipient: RECIPIENT,
        maxAppFeeBps: 10,
      }),
    );

    expect(error).toMatchObject({ _tag: "InvalidAppFeeError", feeBps: 20, maxFeeBps: 10 });
  });

  it("rejects with an InvalidUnshieldError for a recipient that is not an address", async () => {
    const setup = setupOf([1_000_000n]);

    const error = await rejectionOf(() =>
      prepareUnshield(clientOf(setup), {
        bag: setup.bag,
        state: setup.state,
        token: TOKEN,
        amount: 600_000n,
        recipient: "0x1234",
      }),
    );

    expect(error).toMatchObject({ _tag: "InvalidUnshieldError", field: "recipient" });
  });

  it("rejects with a ServiceNotConfiguredError when the client has no indexer", async () => {
    const setup = setupOf([1_000_000n]);

    const error = await rejectionOf(() =>
      prepareUnshield(clientOf(setup, { indexer: false }), {
        bag: setup.bag,
        state: setup.state,
        token: TOKEN,
        amount: 600_000n,
        recipient: RECIPIENT,
      }),
    );

    expect(error).toMatchObject({ _tag: "ServiceNotConfiguredError", service: "indexer" });
  });
});

describe("submitUnshield", () => {
  it("sends a proof that verifies for this pool, App, max App fee, token and change memo, and gives the landed transaction", async () => {
    const setup = setupOf([1_000_000n]);
    const verifier = acceptingVerifier();
    const client = clientOf(setup, { verifier });
    const plan = await prepareUnshield(client, {
      bag: setup.bag,
      state: setup.state,
      token: TOKEN,
      amount: 600_000n,
      recipient: RECIPIENT,
    });
    const statuses: Array<UnshieldStatus> = [];

    const landed = await submitUnshield(client, {
      ...plan,
      onStatus: (status) => {
        statuses.push(status);
      },
    });

    expect(verifier.posted()).toBe(1);
    expect(verifier.verifiedNullifier()).toBe(setup.state.notes[0]?.nullifier.slice(2));
    expect(landed).toMatchObject({
      nonce: 3n,
      transactionHash: LANDED_TX,
      blockNumber: BLOCK + 2n,
      recipient: RECIPIENT,
      amount: 600_000n,
      netAmount: 598_200n,
    });
    expect(statuses).toStrictEqual([
      { status: "proving" },
      { status: "signed", proofHash: landed.proofHash },
      { status: "landed", proofHash: landed.proofHash },
    ]);
  }, 30_000);

  it("rejects with an UnshieldRejectedError with the reason of the Verifier nodes", async () => {
    const setup = setupOf([1_000_000n]);
    const client = clientOf(setup, { verifier: acceptingVerifier({ refusal: "AppFeeTooHigh" }) });
    const plan = await planFor(setup);

    const error = await rejectionOf(() => submitUnshield(client, plan));

    expect(error).toMatchObject({ _tag: "UnshieldRejectedError", code: "AppFeeTooHigh" });
  }, 30_000);

  it("rejects with a ServiceNotConfiguredError when the client has no Verifier nodes", async () => {
    const setup = setupOf([1_000_000n]);
    const plan = await planFor(setup);

    const error = await rejectionOf(() =>
      submitUnshield(clientOf(setup, { verifier: false }), plan),
    );

    expect(error).toMatchObject({ _tag: "ServiceNotConfiguredError", service: "verifiers" });
  });

  it("rejects with a ProverWorkerError for a worker prover", async () => {
    const setup = setupOf([1_000_000n]);
    const plan = await planFor(setup);
    const client = {
      ...clientOf(setup, { verifier: acceptingVerifier() }),
      prover: workerProver({ postMessage: () => undefined }),
    };

    const error = await rejectionOf(() => submitUnshield(client, plan));

    expect(error).toMatchObject({ _tag: "ProverWorkerError" });
  });
});
