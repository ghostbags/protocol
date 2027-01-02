import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parseBundleCommitmentVectors } from "@ghostbags/crypto";
import type { BundleCommitmentVector } from "@ghostbags/crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { getBundle, prepareRegisterBundle, submitRegisterBundle } from "../src/actions/index.ts";
import type { RegisterBundlePlan } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import {
  createGhostClient,
  custom,
  fallback,
  http,
  isGhostBagsError,
  loadCrypto,
  openBag,
} from "../src/index.ts";
import type { Fetch, GhostBagsError, ServiceTransport } from "../src/index.ts";

const DIRECTORY = "0x00000000000000000000000000000000000000d1";
const ACCOUNT = "0x00000000000000000000000000000000000000ac";
const INDEXER = "https://indexer.example";
const TX_HASH = `0x${"ab".repeat(32)}`;

const vectors = parseBundleCommitmentVectors(
  readFileSync(new URL("../../../vectors/bundle-commitments.json", import.meta.url), "utf8"),
).match({
  ok: (parsed) => parsed,
  err: (error) => expect.fail(error.message),
});

const vectorAt = (index: number): BundleCommitmentVector =>
  vectors[index] ?? expect.fail(`no bundle commitment vector ${index}`);

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex.slice(2), "hex"));

const word = (value: number): string => `0x${value.toString(16).padStart(64, "0")}`;

type RpcCall = { readonly method: string };

type Answers = Readonly<Record<string, () => Promise<string | ReadonlyArray<string>>>>;

const chainWithDirectory = (directory: `0x${string}` | undefined): GhostChain => ({
  ...xLayerTestnet,
  contracts:
    directory === undefined
      ? { multicall3: xLayerTestnet.contracts.multicall3 }
      : { multicall3: xLayerTestnet.contracts.multicall3, ghostDirectory: { address: directory } },
});

type ClientOptions = {
  readonly indexer?: ServiceTransport;
  readonly chain?: GhostChain;
};

const clientWith = (answers: Answers, options: ClientOptions = {}) => {
  const calls: Array<string> = [];
  const request = ({ method }: RpcCall) => {
    calls.push(method);
    const answer = answers[method];
    return answer === undefined ? Promise.reject(new Error(`unexpected ${method}`)) : answer();
  };
  return {
    calls,
    client: createGhostClient({
      chain: options.chain ?? chainWithDirectory(DIRECTORY),
      transport: custom({ request }),
      ...(options.indexer === undefined ? null : { indexer: options.indexer }),
    }),
  };
};

const wireBundle = (vector: BundleCommitmentVector, keyBundle = vector.keyBundle) => ({
  ghostAddress: vector.ghostAddress,
  keyBundle,
  commitment: vector.commitment,
  blockNumber: "77",
  transactionHash: TX_HASH,
});

const indexerAnswering = (status: number, body: unknown) => {
  const paths: Array<string> = [];
  const fetch: Fetch = async (input) => {
    paths.push(new URL(String(input)).pathname);
    return Response.json(body, { status });
  };
  return { paths, indexer: http(INDEXER, { fetch }) };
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

describe("getBundle", () => {
  it("returns the bundle when it matches the address and GhostDirectory has it", async () => {
    const vector = vectorAt(0);
    const { paths, indexer } = indexerAnswering(200, wireBundle(vector));
    const { calls, client } = clientWith({ eth_call: async () => word(1234) }, { indexer });

    const bundle = await getBundle(client, { ghostAddress: vector.ghostAddress });

    expect(bundle).toStrictEqual({
      ghostAddress: vector.ghostAddress,
      keyBundle: vector.keyBundle,
      owner: vector.owner,
      xWingPublicKey: vector.xWingPublicKey,
      commitment: vector.commitment,
      blockNumber: 1234n,
    });
    expect(paths).toStrictEqual([`/bundle/${vector.ghostAddress}`]);
    expect(calls).toStrictEqual(["eth_call"]);
  });

  it("asks for the lower-case address when it gets an upper-case one", async () => {
    const vector = vectorAt(1);
    const { paths, indexer } = indexerAnswering(200, wireBundle(vector));
    const { client } = clientWith({ eth_call: async () => word(9) }, { indexer });

    const bundle = await getBundle(client, { ghostAddress: vector.ghostAddress.toUpperCase() });

    expect(bundle.ghostAddress).toBe(vector.ghostAddress);
    expect(paths).toStrictEqual([`/bundle/${vector.ghostAddress}`]);
  });

  it("rejects a bundle that does not match the address, before it reads the chain", async () => {
    const asked = vectorAt(0);
    const { indexer } = indexerAnswering(200, wireBundle(asked, vectorAt(1).keyBundle));
    const { calls, client } = clientWith({ eth_call: async () => word(1) }, { indexer });

    const error = await rejectionOf(() => getBundle(client, { ghostAddress: asked.ghostAddress }));

    expect(error).toMatchObject({
      _tag: "KeyBundleMismatchError",
      ghostAddress: asked.ghostAddress,
    });
    expect(calls).toStrictEqual([]);
  });

  it("rejects a matching bundle that GhostDirectory does not have", async () => {
    const vector = vectorAt(2);
    const { indexer } = indexerAnswering(200, wireBundle(vector));
    const { client } = clientWith({ eth_call: async () => word(0) }, { indexer });

    const error = await rejectionOf(() => getBundle(client, { ghostAddress: vector.ghostAddress }));

    expect(error).toMatchObject({
      _tag: "BundleNotRegisteredError",
      ghostAddress: vector.ghostAddress,
      commitment: vector.commitment,
    });
  });

  it("rejects a bundle that is not 1265 bytes", async () => {
    const vector = vectorAt(0);
    const { indexer } = indexerAnswering(200, wireBundle(vector, `${vector.keyBundle}00`));
    const { client } = clientWith({}, { indexer });

    const error = await rejectionOf(() => getBundle(client, { ghostAddress: vector.ghostAddress }));

    expect(error).toMatchObject({ _tag: "InvalidKeyBundleError", reason: "length" });
  });

  it("rejects with BundleNotFoundError when the indexer has no bundle", async () => {
    const vector = vectorAt(0);
    const { indexer } = indexerAnswering(404, { error: "BundleNotFound", message: "none" });
    const { client } = clientWith({}, { indexer });

    const error = await rejectionOf(() => getBundle(client, { ghostAddress: vector.ghostAddress }));

    expect(error).toMatchObject({ _tag: "BundleNotFoundError", ghostAddress: vector.ghostAddress });
  });

  it("rejects a bad address before it asks the indexer", async () => {
    const address = vectorAt(0).ghostAddress;
    const { paths, indexer } = indexerAnswering(200, {});
    const { client } = clientWith({}, { indexer });

    const error = await rejectionOf(() =>
      getBundle(client, {
        ghostAddress: `${address.slice(0, -1)}${address.endsWith("q") ? "p" : "q"}`,
      }),
    );

    expect(error).toMatchObject({ _tag: "InvalidGhostAddressError", reason: "checksum" });
    expect(paths).toStrictEqual([]);
  });

  it("rejects when the client has no indexer", async () => {
    const { client } = clientWith({});

    const error = await rejectionOf(() =>
      getBundle(client, { ghostAddress: vectorAt(0).ghostAddress }),
    );

    expect(error).toMatchObject({ _tag: "ServiceNotConfiguredError", service: "indexer" });
  });

  it("moves to the next indexer when one fails", async () => {
    const vector = vectorAt(0);
    const down = http("https://down.example", {
      fetch: () => Promise.reject(new TypeError("fetch failed")),
    });
    const busy = http("https://busy.example", {
      fetch: async () => new Response("busy", { status: 503 }),
    });
    const { indexer } = indexerAnswering(200, wireBundle(vector));
    const { client } = clientWith(
      { eth_call: async () => word(5) },
      { indexer: fallback([down, busy, indexer]) },
    );

    const bundle = await getBundle(client, { ghostAddress: vector.ghostAddress });

    expect(bundle.blockNumber).toBe(5n);
  });

  it("rejects with IndexerUnavailableError when every indexer fails", async () => {
    const down = http("https://down.example", {
      fetch: () => Promise.reject(new TypeError("fetch failed")),
    });
    const { client } = clientWith({}, { indexer: fallback([down, down]) });

    const error = await rejectionOf(() =>
      getBundle(client, { ghostAddress: vectorAt(0).ghostAddress }),
    );

    expect(error._tag).toBe("IndexerUnavailableError");
  });

  it("rejects with IndexerUnavailableError when the answer is not a bundle", async () => {
    const { indexer } = indexerAnswering(200, { keyBundle: 12 });
    const { client } = clientWith({}, { indexer });

    const error = await rejectionOf(() =>
      getBundle(client, { ghostAddress: vectorAt(0).ghostAddress }),
    );

    expect(error._tag).toBe("IndexerUnavailableError");
  });

  it("rejects on a chain with no GhostDirectory", async () => {
    const vector = vectorAt(0);
    const { indexer } = indexerAnswering(200, wireBundle(vector));
    const { client } = clientWith({}, { indexer, chain: chainWithDirectory(undefined) });

    const error = await rejectionOf(() => getBundle(client, { ghostAddress: vector.ghostAddress }));

    expect(error).toMatchObject({ _tag: "ContractNotDeployedError", contract: "ghostDirectory" });
  });
});

describe("prepareRegisterBundle", () => {
  it("plans the registration of the Bag's key bundle", async () => {
    const vector = vectorAt(0);
    const { client } = clientWith({ eth_call: async () => word(0) });

    const plan = await prepareRegisterBundle(client, {
      bag: openBag(bytes(vector.bagSeed)),
      account: ACCOUNT,
    });

    expect(plan).toStrictEqual({
      ghostDirectory: DIRECTORY,
      account: ACCOUNT,
      ghostAddress: vector.ghostAddress,
      keyBundle: vector.keyBundle,
      commitment: vector.commitment,
    });
  });

  it("rejects a Bag whose bundle is already registered", async () => {
    const vector = vectorAt(1);
    const { client } = clientWith({ eth_call: async () => word(321) });

    const error = await rejectionOf(() =>
      prepareRegisterBundle(client, { bag: openBag(bytes(vector.bagSeed)) }),
    );

    expect(error).toMatchObject({
      _tag: "BundleAlreadyRegisteredError",
      ghostAddress: vector.ghostAddress,
      blockNumber: 321n,
    });
  });
});

const plan = (): RegisterBundlePlan => ({
  ghostDirectory: DIRECTORY,
  account: undefined,
  ghostAddress: vectorAt(0).ghostAddress,
  keyBundle: vectorAt(0).keyBundle,
  commitment: vectorAt(0).commitment,
});

describe("submitRegisterBundle", () => {
  it("rejects when the wallet has no account", async () => {
    const { calls, client } = clientWith({ eth_accounts: async () => [] });

    const error = await rejectionOf(() => submitRegisterBundle(client, plan()));

    expect(error._tag).toBe("NoWalletAccountError");
    expect(calls).toStrictEqual(["eth_accounts"]);
  });

  it("rejects with WalletRejectedError when the wallet refuses the transaction", async () => {
    const { client } = clientWith({
      eth_accounts: async () => [ACCOUNT],
      eth_call: async () => word(0),
      eth_chainId: async () => "0x7a0",
      eth_estimateGas: async () => "0x100000",
      eth_sendTransaction: () =>
        Promise.reject(Object.assign(new Error("User rejected the request."), { code: 4001 })),
    });

    const error = await rejectionOf(() => submitRegisterBundle(client, plan()));

    expect(error._tag).toBe("WalletRejectedError");
  });
});
