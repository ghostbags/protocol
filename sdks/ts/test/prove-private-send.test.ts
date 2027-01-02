import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { noteTree, noteTreePath, verifyPrivateSend } from "@ghostbags/crypto";
import { noteCommitment, verifyTransfer } from "@orbinum/crypto";
import { Result } from "better-result";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { ghostActions, provePrivateSend } from "../src/actions/index.ts";
import type { ProvePrivateSendParameters } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import {
  createGhostClient,
  http,
  isGhostBagsError,
  loadCrypto,
  openBag,
  workerProver,
} from "../src/index.ts";
import type { Bag, GhostBagsError, Prover } from "../src/index.ts";
import { serveProver } from "../src/shell/serve-prover.ts";

const POOL_A = "0x5eed00000000000000000000000000000000a001";
const POOL_B = "0x5eed00000000000000000000000000000000b002";
const ASSET = 1;
const MEMOS = [new Uint8Array(101).fill(0x11), new Uint8Array(101).fill(0x12)] as const;

const wasm = (): Uint8Array => {
  const require = createRequire(import.meta.url);
  return readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm"));
};

const chainWithPool: GhostChain = {
  ...xLayerTestnet,
  contracts: { ...xLayerTestnet.contracts, ghostPool: { address: POOL_A } },
};

const chainWithoutPool: GhostChain = {
  ...xLayerTestnet,
  contracts: Object.fromEntries(
    Object.entries(xLayerTestnet.contracts).filter(([name]) => name !== "ghostPool"),
  ),
};

const counterRandom = () => {
  let next = 0;
  return (length: number): Uint8Array => {
    next += 1;
    return Uint8Array.from({ length }, (_, at) => (next * 53 + at) % 256);
  };
};

const clientWith = (prover?: Prover, chain: GhostChain = chainWithPool) =>
  createGhostClient({
    chain,
    transport: http("http://127.0.0.1:9"),
    randomBytes: counterRandom(),
    ...(prover === undefined ? null : { prover }),
  });

const blindingOf = (byte: number): string => byte.toString(16).padStart(2, "0").repeat(48);

let sender: Bag;
let receiver: Bag;

const parameters = (
  overrides: Partial<ProvePrivateSendParameters> = {},
): ProvePrivateSendParameters => {
  const blinding = blindingOf(0x05);
  const tree = noteTree([noteCommitment("1000000", ASSET, sender.owner, blinding)]).unwrap();
  return {
    bag: sender,
    inputs: [{ value: 1_000_000n, blinding, path: noteTreePath(tree, 0).unwrap() }],
    outputs: [
      { value: 700_000n, owner: receiver.owner, blinding: blindingOf(0x06) },
      { value: 298_000n, owner: sender.owner, blinding: blindingOf(0x07) },
    ],
    asset: ASSET,
    fee: 2000n,
    memos: MEMOS,
    ...overrides,
  };
};

const rejection = <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

const channelWorker = (): Prover => {
  const channel = new MessageChannel();
  serveProver(channel.port2);
  return workerProver(channel.port1);
};

const replyingWorker = (reply: unknown): Prover => {
  const channel = new MessageChannel();
  channel.port2.addEventListener("message", (event) => event.ports[0]?.postMessage(reply));
  channel.port2.start();
  return workerProver(channel.port1);
};

const silentWorker = (timeoutMs: number): Prover => {
  const channel = new MessageChannel();
  return workerProver(channel.port1, { timeoutMs });
};

beforeAll(async () => {
  await loadCrypto({ wasm: wasm() });
  sender = openBag(new Uint8Array(32).fill(0x03));
  receiver = openBag(new Uint8Array(32).fill(0x7f));
});

describe("provePrivateSend", () => {
  it("makes a proof that the library verifier accepts", async () => {
    const { proof, statement } = await provePrivateSend(clientWith(), parameters());

    expect(statement.air).toBe("orbinum/transfer/v1-n2");
    expect(statement.fee).toBe("2000");
    expect(Result.try(() => verifyTransfer(JSON.stringify(statement), proof)).isOk()).toBe(true);
  });

  it("makes a proof for the pool of the client that does not verify with another pool", async () => {
    const { proof, statement } = await provePrivateSend(clientWith(), parameters());
    const check = (pool: `0x${string}`) =>
      verifyPrivateSend({ chainId: 1952n, pool, memos: MEMOS, statement, proof });

    const forPoolB = check(POOL_B);

    expect(check(POOL_A).isOk()).toBe(true);
    expect(forPoolB.isErr() && forPoolB.error).toMatchObject({
      _tag: "InvalidTransferProofError",
    });
  });

  it("is a method of a client extended with ghostActions", async () => {
    const client = clientWith().extend(ghostActions);

    const { proofHash } = await client.provePrivateSend(parameters());

    expect(proofHash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("rejects with a ContractNotDeployedError on a chain with no GhostPool", async () => {
    const error = await rejection(() =>
      provePrivateSend(clientWith(undefined, chainWithoutPool), parameters()),
    );

    expect(error).toMatchObject({ _tag: "ContractNotDeployedError", contract: "ghostPool" });
  });

  it("rejects with a ValueNotConservedError when the notes do not add up", async () => {
    const error = await rejection(() => provePrivateSend(clientWith(), parameters({ fee: 0n })));

    expect(error).toMatchObject({
      _tag: "ValueNotConservedError",
      inputTotal: 1_000_000n,
      outputTotal: 998_000n,
      fee: 0n,
    });
  });
});

describe("provePrivateSend with a worker prover", () => {
  it("gives the same proof as the local prover", async () => {
    const local = await provePrivateSend(clientWith(), parameters());

    const inWorker = await provePrivateSend(clientWith(channelWorker()), parameters());

    expect(inWorker.proofHash).toBe(local.proofHash);
    expect(inWorker.statement).toEqual(local.statement);
    expect(inWorker.proof).toEqual(local.proof);
  });

  it("rejects with the TransferProveError of the worker", async () => {
    const input = parameters();
    const note = input.inputs[0] ?? expect.fail("no input");

    const error = await rejection(() =>
      provePrivateSend(clientWith(channelWorker()), {
        ...input,
        inputs: [note, note],
        outputs: [{ value: 1_998_000n, owner: receiver.owner, blinding: blindingOf(0x06) }],
      }),
    );

    expect(error._tag).toBe("TransferProveError");
  });

  it("rejects with a ProverWorkerError when the worker reply is not a proof", async () => {
    const error = await rejection(() =>
      provePrivateSend(clientWith(replyingWorker({ status: "ok", value: "proof" })), parameters()),
    );

    expect(error._tag).toBe("ProverWorkerError");
  });

  it("rejects with a ProverTimeoutError when the worker does not reply in time", async () => {
    const error = await rejection(() =>
      provePrivateSend(clientWith(silentWorker(50)), parameters()),
    );

    expect(error).toMatchObject({ _tag: "ProverTimeoutError", timeoutMs: 50 });
  });
});
