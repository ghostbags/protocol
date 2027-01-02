import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  noteTree,
  noteTreePath,
  provePrivateSend,
  proveUnshield,
  screeningDigest,
} from "@ghostbags/crypto";
import {
  commitmentFromHidden,
  hiddenOwner,
  owner,
  sealTagged,
  selfChannel,
  spendingKey,
} from "@orbinum/crypto";
import type { Address, Hex } from "viem";
import {
  BaseError,
  ContractFunctionRevertedError,
  bytesToHex,
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeAbiParameters,
  decodeFunctionData,
  hexToBytes,
  http,
  keccak256,
  parseAbi,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { encodeVerifyInput } from "xlayer-pqc/ml-dsa";
import {
  batchSigner,
  chainSender,
  decodePendingResult,
  loadCryptoLibrary,
  loadRelayerConfig,
  POOL_RESULT_ABI,
  poolCall,
  runRelayer,
  screenerKeyFromSeed,
  startPoolVerifier,
  verifyRequestInput,
} from "../../src/index.ts";
import type {
  PendingResult,
  ReceiveOutcome,
  RunningPoolVerifier,
  RunningRelayer,
  SendResult,
  PrivateSendRequest,
  UnshieldRequest,
} from "../../src/index.ts";
import { TEST_NODES, verifierEnv } from "../committee-keys.ts";
import type { Anvil } from "./anvil.ts";
import { anvilPort, startAnvil } from "./anvil.ts";
import { deployCommitteeVerifier, ML_DSA_65_PRECOMPILE, stubAcceptSlot } from "./contracts.ts";
import type { ScreeningChain } from "./screening-pool.ts";
import { deployScreeningPool, MIN_SHIELD, shieldFrom, TEST_TOKEN_ABI } from "./screening-pool.ts";

const ACCEPTED: Hex = `0x${"00".repeat(31)}01`;
const RELAYER_KEY: Hex = "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a";
const RELAYER_ADDRESS = privateKeyToAccount(RELAYER_KEY).address;
const SCREENER_KEY = screenerKeyFromSeed(new Uint8Array(32).fill(0x26));
const SCRATCH = join(import.meta.dirname, "..", "..", ".vitest", "private-send");
const ASSET = 1;
const NETWORK_FEE = 2000n;
const NOTE_VALUE = MIN_SHIELD - MIN_SHIELD / 1000n;
const PAID = 60_000n;
const WAIT_STEP_MS = 50;
const WAIT_LIMIT_MS = 30_000;

const POOL_ABI = parseAbi([
  "function noteCount() view returns (uint256)",
  "function currentRoot() view returns (bytes)",
  "function nonce() view returns (uint256)",
  "function nullifierSpent(bytes nullifier) view returns (bool)",
  "function approve(uint256[] batch, bytes signature)",
  "error WrongNonce(uint256 nonce, uint256 expected)",
  "error SpentNullifier(uint256 index)",
]);

type Bag = {
  readonly seed: Uint8Array;
  readonly spendingKey: string;
  readonly owner: string;
};

const bagOf = (fill: number): Bag => {
  const seed = new Uint8Array(32).fill(fill);
  const sk = spendingKey(seed, 0);
  return { seed, spendingKey: sk, owner: owner(sk) };
};

const sender = (): Bag => bagOf(0x26);
const receiver = (): Bag => bagOf(0x62);

type Note = { readonly value: bigint; readonly blinding: string; readonly commitment: string };

const blindingOf = (byte: number): string => byte.toString(16).padStart(2, "0").repeat(48);

const noteOf = (bag: Bag, value: bigint, blinding: string): Note => ({
  value,
  blinding,
  commitment: commitmentFromHidden(value.toString(), ASSET, hiddenOwner(bag.owner, blinding)),
});

const memoFor = (bag: Bag, counter: number, note: Note): Hex =>
  bytesToHex(
    sealTagged(
      selfChannel(bag.seed, 0),
      counter,
      JSON.stringify({ value: note.value.toString(), asset: ASSET, blinding: note.blinding }),
    ),
  );

const counterRandom = (start: number) => {
  let next = start;
  return (length: number): Uint8Array => {
    next += 1;
    return Uint8Array.from({ length }, (_, at) => (next * 29 + at) % 256);
  };
};

type Setup = {
  readonly anvil: Anvil;
  readonly chain: ScreeningChain;
  readonly ownerAccount: Address;
  readonly depositor: Address;
  readonly deployBlock: bigint;
};

type Services = {
  readonly nodes: ReadonlyArray<RunningPoolVerifier>;
  readonly relayer: RunningRelayer;
  readonly outcomes: () => ReadonlyArray<ReceiveOutcome>;
};

const state: { setup?: Setup; services?: Services; folder?: string } = {};

const ready = (): Setup => state.setup ?? expect.fail("The local chain did not start.");
const running = (): Services => state.services ?? expect.fail("The services did not start.");

const clients = (rpcUrl: string) => ({
  public: createPublicClient({ chain: foundry, transport: http(rpcUrl) }),
  test: createTestClient({ chain: foundry, mode: "anvil", transport: http(rpcUrl) }),
  wallet: createWalletClient({ chain: foundry, transport: http(rpcUrl) }),
});

const acceptOnStub = async (publicKey: Hex, signature: Hex, message: Hex): Promise<void> => {
  const input = encodeVerifyInput(
    hexToBytes(publicKey),
    hexToBytes(signature),
    hexToBytes(message),
  );
  await clients(ready().anvil.rpcUrl).test.setStorageAt({
    address: ML_DSA_65_PRECOMPILE,
    index: stubAcceptSlot(input),
    value: ACCEPTED,
  });
};

const throughStub =
  (send: SendResult): SendResult =>
  async (result) => {
    for (const signed of result.signatures) {
      await acceptOnStub(signed.publicKey, signed.signature, result.digest);
    }
    return send(result);
  };

const approve = async (shieldIds: ReadonlyArray<bigint>): Promise<void> => {
  const { anvil, chain, ownerAccount } = ready();
  const batch = { chainId: 31_337n, pool: chain.pool, decision: "approve", shieldIds } as const;
  const signature = batchSigner({ key: SCREENER_KEY, chainId: batch.chainId, pool: chain.pool })(
    batch,
  ).unwrap();
  const [publicKey, mlDsaSignature] = decodeAbiParameters(
    [{ type: "bytes" }, { type: "bytes" }],
    signature,
  );
  await acceptOnStub(publicKey, mlDsaSignature, screeningDigest(batch).unwrap());
  const { public: reader, wallet } = clients(anvil.rpcUrl);
  const hash = await wallet.writeContract({
    account: ownerAccount,
    chain: foundry,
    address: chain.pool,
    abi: POOL_ABI,
    functionName: "approve",
    args: [shieldIds, signature],
  });
  expect((await reader.waitForTransactionReceipt({ hash })).status).toBe("success");
};

const readPool = <Name extends "noteCount" | "currentRoot" | "nonce">(functionName: Name) =>
  clients(ready().anvil.rpcUrl).public.readContract({
    address: ready().chain.pool,
    abi: POOL_ABI,
    functionName,
  });

const spent = (nullifier: Hex): Promise<boolean> =>
  clients(ready().anvil.rpcUrl).public.readContract({
    address: ready().chain.pool,
    abi: POOL_ABI,
    functionName: "nullifierSpent",
    args: [nullifier],
  });

const tokenBalance = (account: Address): Promise<bigint> =>
  clients(ready().anvil.rpcUrl).public.readContract({
    address: ready().chain.token,
    abi: TEST_TOKEN_ABI,
    functionName: "balanceOf",
    args: [account],
  });

const eventually = async (check: () => Promise<boolean>, what: string): Promise<void> => {
  for (let waited = 0; waited < WAIT_LIMIT_MS; waited += WAIT_STEP_MS) {
    if (await check()) {
      return;
    }
    await sleep(WAIT_STEP_MS);
  }
  expect.fail(`Timed out: ${what}`);
};

const sendRequest = (parameters: {
  readonly from: Bag;
  readonly to: Bag;
  readonly leaves: ReadonlyArray<string>;
  readonly leaf: number;
  readonly note: Note;
  readonly paid: bigint;
  readonly counter: number;
}): PrivateSendRequest => {
  const { from, to, leaves, leaf, note, paid, counter } = parameters;
  const tree = noteTree(leaves).unwrap();
  const received = noteOf(to, paid, blindingOf(0x40 + counter));
  const change = noteOf(from, note.value - paid - NETWORK_FEE, blindingOf(0x70 + counter));
  const memos = [memoFor(to, counter, received), memoFor(from, counter + 1, change)] as const;
  const proved = provePrivateSend({
    chainId: BigInt(foundry.id),
    pool: ready().chain.pool,
    spendingKey: from.spendingKey,
    inputs: [
      { value: note.value, blinding: note.blinding, path: noteTreePath(tree, leaf).unwrap() },
    ],
    outputs: [
      { value: received.value, owner: to.owner, blinding: received.blinding },
      { value: change.value, owner: from.owner, blinding: change.blinding },
    ],
    asset: ASSET,
    fee: NETWORK_FEE,
    memos: [hexToBytes(memos[0]), hexToBytes(memos[1])],
    randomBytes: counterRandom(counter * 100),
  }).unwrap();
  return {
    proof: bytesToHex(proved.proof),
    statement: proved.statement,
    memos,
    token: ready().chain.token,
  };
};

const postVerify = async (request: PrivateSendRequest | UnshieldRequest) => {
  const [leader] = running().nodes;
  const response = await fetch(`http://127.0.0.1:${leader?.port ?? 0}/verify`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(verifyRequestInput(request)),
  });
  const body: unknown = await response.json();
  return { status: response.status, body };
};

const resultOf = (body: unknown): PendingResult =>
  decodePendingResult(
    typeof body === "object" && body !== null && "result" in body ? body.result : undefined,
  ).match({
    ok: (result) => result,
    err: () => expect.fail(`No result in ${JSON.stringify(body).slice(0, 300)}`),
  });

const revertOf = async (run: () => Promise<object>): Promise<string | undefined> =>
  run().then(
    () => "accepted",
    (error: unknown) => {
      const reverted =
        error instanceof BaseError
          ? error.walk((inner) => inner instanceof ContractFunctionRevertedError)
          : undefined;
      return reverted instanceof ContractFunctionRevertedError
        ? reverted.data?.errorName
        : undefined;
    },
  );

const startNodes = async (): Promise<ReadonlyArray<RunningPoolVerifier>> => {
  await mkdir(SCRATCH, { recursive: true });
  const folder = await mkdtemp(join(SCRATCH, "run-"));
  state.folder = folder;
  const { anvil, chain, deployBlock } = ready();
  const start = async (index: number, urls: string): Promise<RunningPoolVerifier> => {
    const node = TEST_NODES[index] ?? expect.fail(`No test node ${index + 1}`);
    const started = await startPoolVerifier(
      verifierEnv(node, {
        VERIFIER_NODE_URLS: urls,
        VERIFIER_NONCE_FILE: join(folder, `nonce-${node.nodeId}.json`),
        VERIFIER_COSIGN_TIMEOUT_MS: "20000",
        RPC_URL: anvil.rpcUrl,
        VERIFIER_POOL_ADDRESS: chain.pool,
        VERIFIER_POOL_FROM_BLOCK: deployBlock.toString(),
        VERIFIER_POLL_MS: "100",
        VERIFIER_LAND_TIMEOUT_MS: "20000",
      }),
      { onCommit: () => undefined, onReadError: () => undefined },
    );
    return started.isOk() ? started.value : expect.fail(started.error.message);
  };
  const unused = "http://127.0.0.1:9,http://127.0.0.1:9,http://127.0.0.1:9";
  const second = await start(1, unused);
  const third = await start(2, unused);
  const leader = await start(
    0,
    [
      "http://127.0.0.1:9",
      `http://127.0.0.1:${second.port}`,
      `http://127.0.0.1:${third.port}`,
    ].join(","),
  );
  return [leader, second, third];
};

const startRelayer = async (
  feeds: readonly [string, string],
  onOutcome: (outcome: ReceiveOutcome) => void,
): Promise<RunningRelayer> => {
  const config = loadRelayerConfig({
    RELAYER_KEY,
    RELAYER_FEED_URLS: feeds.join(","),
    RELAYER_POOL_ADDRESS: ready().chain.pool,
    RELAYER_RETRY_MS: "50",
    RPC_URL: ready().anvil.rpcUrl,
    PORT: "0",
  });
  const relayerConfig = config.isOk() ? config.value : expect.fail(config.error.message);
  const send = chainSender({
    rpcUrl: relayerConfig.rpcUrl,
    account: relayerConfig.account,
    call: poolCall,
  });
  const relayer = await runRelayer(relayerConfig, throughStub(send), onOutcome);
  return relayer.isOk() ? relayer.value : expect.fail(relayer.error.message);
};

const deploy = async (anvil: Anvil): Promise<Setup> => {
  const { public: reader, test, wallet } = clients(anvil.rpcUrl);
  const [ownerAccount, depositor] = await wallet.getAddresses();
  if (ownerAccount === undefined || depositor === undefined) {
    return expect.fail("anvil has fewer than 2 accounts");
  }
  await test.setBalance({ address: RELAYER_ADDRESS, value: 10n ** 20n });
  const [first, second, third] = TEST_NODES.map((node) => keccak256(node.publicKey));
  const verifier = await deployCommitteeVerifier(anvil.rpcUrl, [
    first ?? "0x",
    second ?? "0x",
    third ?? "0x",
  ]);
  const verifierAddress = verifier.isOk() ? verifier.value : expect.fail(verifier.error);
  const deployBlock = await reader.getBlockNumber();
  const chain = await deployScreeningPool(
    anvil.rpcUrl,
    ownerAccount,
    keccak256(SCREENER_KEY.publicKey),
    verifierAddress,
  );
  return {
    anvil,
    chain: chain.isOk() ? chain.value : expect.fail(chain.error),
    ownerAccount,
    depositor,
    deployBlock,
  };
};

const sentTransactions = (): ReadonlyArray<Hex> =>
  running()
    .outcomes()
    .flatMap((outcome) => (outcome.status === "sent" ? [outcome.txHash] : []));

const shielded = (): ReadonlyArray<Note> => [
  noteOf(sender(), NOTE_VALUE, blindingOf(0x11)),
  noteOf(sender(), NOTE_VALUE, blindingOf(0x12)),
];

beforeAll(async () => {
  (await loadCryptoLibrary()).unwrap();
  const port = anvilPort();
  if (port === undefined) {
    return expect.fail("Set ANVIL_PORT to a free port for the local chain.");
  }
  const anvil = await startAnvil(port);
  if (anvil.isErr()) {
    return expect.fail(anvil.error);
  }
  state.setup = await deploy(anvil.value);
  const nodes = await startNodes();
  const outcomes: Array<ReceiveOutcome> = [];
  const [leader, second] = nodes;
  const relayer = await startRelayer(
    [`http://127.0.0.1:${leader?.port ?? 0}`, `http://127.0.0.1:${second?.port ?? 0}`],
    (outcome) => {
      outcomes.push(outcome);
    },
  );
  state.services = { nodes, relayer, outcomes: () => outcomes };
  const { chain, ownerAccount, depositor } = ready();
  for (const [index, note] of shielded().entries()) {
    const hidden = hiddenOwner(sender().owner, note.blinding);
    await shieldFrom(anvil.value.rpcUrl, chain, ownerAccount, depositor, {
      hiddenOwner: `0x${hidden}`,
      memo: memoFor(sender(), index + 1, note),
    });
  }
  await approve([1n, 2n]);
  await eventually(async () => (await readPool("noteCount")) === 2n, "2 shielded notes");
  return undefined;
}, 120_000);

afterAll(async () => {
  const services = state.services;
  if (services !== undefined) {
    await services.relayer.close();
    await Promise.all(services.nodes.map((node) => node.close()));
  }
  if (state.folder !== undefined) {
    await rm(state.folder, { recursive: true, force: true });
  }
  await state.setup?.anvil.stop();
}, 30_000);

const landed: { first?: PendingResult; received?: Note } = {};

describe("a private send lands on a local chain", () => {
  it("lands a send between 2 Bags through the Committee and the relayer, and pays the relayer the Network fee", async () => {
    const leaves = shielded().map((note) => note.commitment);
    const request = sendRequest({
      from: sender(),
      to: receiver(),
      leaves,
      leaf: 0,
      note: shielded()[0] ?? expect.fail("No shielded note."),
      paid: PAID,
      counter: 3,
    });
    const poolBalance = await tokenBalance(ready().chain.pool);

    const reply = await postVerify(request);

    expect(reply.status).toBe(200);
    const result = resultOf(reply.body);
    expect(result.fields.kind).toBe("transact");
    expect(result.fields.nonce).toBe(1n);
    await eventually(async () => (await readPool("noteCount")) === 4n, "the 2 new notes");
    expect(await readPool("nonce")).toBe(2n);
    expect(await readPool("currentRoot")).toBe(result.fields.newRoot);
    const [first, second] = request.statement.nullifiers;
    expect(await spent(`0x${first}`)).toBe(true);
    expect(await spent(`0x${second}`)).toBe(true);
    expect(await tokenBalance(RELAYER_ADDRESS)).toBe(NETWORK_FEE);
    expect(await tokenBalance(ready().chain.pool)).toBe(poolBalance - NETWORK_FEE);
    const transactTx = sentTransactions().at(-1) ?? expect.fail("The relayer sent nothing.");
    const receipt = await clients(ready().anvil.rpcUrl).public.getTransactionReceipt({
      hash: transactTx,
    });
    expect(receipt.from.toLowerCase()).toBe(RELAYER_ADDRESS.toLowerCase());
    expect(receipt.to?.toLowerCase()).toBe(ready().chain.pool.toLowerCase());
    landed.first = result;
    landed.received = noteOf(receiver(), PAID, blindingOf(0x43));
  }, 90_000);

  it("lets the receiver spend the received note against the new root", async () => {
    const received = landed.received ?? expect.fail("The first send did not land.");
    const change = noteOf(sender(), NOTE_VALUE - PAID - NETWORK_FEE, blindingOf(0x73));
    const leaves = [
      ...shielded().map((note) => note.commitment),
      received.commitment,
      change.commitment,
    ];
    const request = sendRequest({
      from: receiver(),
      to: sender(),
      leaves,
      leaf: 2,
      note: received,
      paid: 10_000n,
      counter: 5,
    });

    const reply = await postVerify(request);

    expect(reply.status).toBe(200);
    expect(resultOf(reply.body).fields.nonce).toBe(2n);
    await eventually(
      async () => (await readPool("noteCount")) === 6n,
      "the notes of the second send",
    );
    expect(await tokenBalance(RELAYER_ADDRESS)).toBe(2n * NETWORK_FEE);
  }, 90_000);

  it("reverts a late copy on the nonce and a reused nullifier on the nullifier check", async () => {
    const { anvil, chain, ownerAccount } = ready();
    const transacts = await Promise.all(
      sentTransactions().map((hash) => clients(anvil.rpcUrl).public.getTransaction({ hash })),
    );
    const transactCall = transacts
      .map((sent) => decodeFunctionData({ abi: POOL_RESULT_ABI, data: sent.input }))
      .find((call) => call.functionName === "transact");
    const [result, signatures] = transactCall?.args ?? expect.fail("No transact was sent.");
    const simulate = (copy: typeof result) => () =>
      clients(anvil.rpcUrl).public.simulateContract({
        account: ownerAccount,
        address: chain.pool,
        abi: [...POOL_RESULT_ABI, ...POOL_ABI],
        functionName: "transact",
        args: [copy, signatures],
      });

    expect(await revertOf(simulate(result))).toBe("WrongNonce");
    const reused = {
      ...result,
      nonce: await readPool("nonce"),
      oldRoot: await readPool("currentRoot"),
    };
    expect(await revertOf(simulate(reused))).toBe("SpentNullifier");
  }, 60_000);
});

describe("an unshield lands on a local chain", () => {
  it("pays the recipient the amount minus the Protocol fee, pays the relayer the Network fee and adds the change note", async () => {
    const recipient = privateKeyToAccount(
      keccak256(bytesToHex(new Uint8Array(32).fill(0x29))),
    ).address;
    const note = shielded()[1] ?? expect.fail("No second shielded note.");
    const leaves = [
      ...shielded().map((shieldedNote) => shieldedNote.commitment),
      noteOf(receiver(), PAID, blindingOf(0x43)).commitment,
      noteOf(sender(), NOTE_VALUE - PAID - NETWORK_FEE, blindingOf(0x73)).commitment,
      noteOf(sender(), 10_000n, blindingOf(0x45)).commitment,
      noteOf(receiver(), PAID - 10_000n - NETWORK_FEE, blindingOf(0x75)).commitment,
    ];
    const amount = 50_000n;
    const change = noteOf(sender(), note.value - amount - NETWORK_FEE, blindingOf(0x79));
    const changeMemo = memoFor(sender(), 9, change);
    const proved = proveUnshield({
      chainId: BigInt(foundry.id),
      pool: ready().chain.pool,
      appId: 0n,
      maxAppFeeBps: 0,
      token: ready().chain.token,
      changeMemo: hexToBytes(changeMemo),
      spendingKey: sender().spendingKey,
      note: {
        value: note.value,
        blinding: note.blinding,
        path: noteTreePath(noteTree(leaves).unwrap(), 1).unwrap(),
      },
      asset: ASSET,
      amount,
      fee: NETWORK_FEE,
      recipient,
      change: { owner: sender().owner, blinding: change.blinding },
      randomBytes: counterRandom(900),
    }).unwrap();
    const relayerBalance = await tokenBalance(RELAYER_ADDRESS);
    const request: UnshieldRequest = {
      proof: bytesToHex(proved.proof),
      statement: proved.statement,
      token: ready().chain.token,
      appId: 0n,
      maxAppFeeBps: 0,
      changeMemo,
    };

    const reply = await postVerify(request);

    expect(reply.status).toBe(200);
    const result = resultOf(reply.body);
    await eventually(async () => (await readPool("noteCount")) === 7n, "the change note");
    expect(await readPool("currentRoot")).toBe(result.fields.newRoot);
    expect(await spent(`0x${proved.statement.nullifier}`)).toBe(true);
    expect(await tokenBalance(recipient)).toBe(amount - amount / 1000n);
    expect(await tokenBalance(RELAYER_ADDRESS)).toBe(relayerBalance + NETWORK_FEE);
    expect(await clients(ready().anvil.rpcUrl).public.getBalance({ address: recipient })).toBe(0n);
  }, 90_000);
});
