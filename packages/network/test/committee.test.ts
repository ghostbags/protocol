import { createServer } from "node:http";
import type { Server } from "node:http";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { resultDigest } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Hex } from "viem";
import { hexToBytes } from "viem";
import { afterAll, afterEach, describe, expect, it } from "vite-plus/test";
import { verify } from "xlayer-pqc/ml-dsa";
import { ResultNotLandedError, startVerifier } from "../src/index.ts";
import type {
  BuildResult,
  CommitteeResult,
  NodeId,
  ResultServices,
  RunningVerifier,
} from "../src/index.ts";
import { TEST_NODES, verifierEnv } from "./committee-keys.ts";
import { fakePool, fieldsFor, GENESIS, valueRequest } from "./fake-pool.ts";
import type { FakePool } from "./fake-pool.ts";

const SCRATCH = join(import.meta.dirname, "..", ".vitest", "committee");

const running: Array<{ readonly close: () => Promise<void> }> = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()));
});

afterAll(async () => {
  await rm(SCRATCH, { recursive: true, force: true });
});

const nonceFile = async (): Promise<string> => {
  await mkdir(SCRATCH, { recursive: true });
  return join(await mkdtemp(join(SCRATCH, "node-")), "nonce.json");
};

const landOn =
  (pool: FakePool): ResultServices["land"] =>
  (result) => {
    pool.land(result);
    return Promise.resolve(Result.ok());
  };

type NodePlan = {
  readonly build?: BuildResult;
  readonly url?: string;
};

type CommitteeOptions = {
  readonly leaderId?: NodeId;
  readonly pool?: FakePool;
  readonly land?: ResultServices["land"];
  readonly nodes?: Partial<Record<NodeId, NodePlan>>;
  readonly timeoutMs?: number;
};

const UNUSED_URL = "http://127.0.0.1:9";

const startNode = async (
  nodeId: NodeId,
  urls: readonly [string, string, string],
  options: CommitteeOptions,
  services: ResultServices,
): Promise<RunningVerifier> => {
  const node = TEST_NODES[nodeId - 1] ?? expect.fail(`No test node ${nodeId}`);
  const result = await startVerifier(
    verifierEnv(node, {
      VERIFIER_LEADER_ID: String(options.leaderId ?? 1),
      VERIFIER_NODE_URLS: urls.join(","),
      VERIFIER_NONCE_FILE: await nonceFile(),
      VERIFIER_COSIGN_TIMEOUT_MS: String(options.timeoutMs ?? 2000),
    }),
    services,
  );
  if (result.isErr()) {
    return expect.fail(result.error.message);
  }
  running.push(result.value);
  return result.value;
};

const NODE_IDS = [1, 2, 3] as const;

const startCommittee = async (options: CommitteeOptions = {}) => {
  const leaderId = options.leaderId ?? 1;
  const pool = options.pool ?? fakePool();
  const servicesOf = (nodeId: NodeId): ResultServices => ({
    build: options.nodes?.[nodeId]?.build ?? pool.build,
    land: options.land ?? landOn(pool),
  });
  const urls: Array<string> = [UNUSED_URL, UNUSED_URL, UNUSED_URL];
  const nodes: Partial<Record<NodeId, RunningVerifier>> = {};
  for (const nodeId of NODE_IDS.filter((id) => id !== leaderId)) {
    const fixed = options.nodes?.[nodeId]?.url;
    if (fixed === undefined) {
      const started = await startNode(
        nodeId,
        [UNUSED_URL, UNUSED_URL, UNUSED_URL],
        options,
        servicesOf(nodeId),
      );
      nodes[nodeId] = started;
      urls[nodeId - 1] = `http://127.0.0.1:${started.port}`;
    } else {
      urls[nodeId - 1] = fixed;
    }
  }
  const [url1 = UNUSED_URL, url2 = UNUSED_URL, url3 = UNUSED_URL] = urls;
  const leader = await startNode(leaderId, [url1, url2, url3], options, servicesOf(leaderId));
  nodes[leaderId] = leader;
  return { leader, nodes, pool };
};

const listen = async (server: Readonly<Server>): Promise<string> => {
  await new Promise<void>((done) => {
    server.listen(0, "127.0.0.1", () => done());
  });
  const address = server.address();
  return typeof address === "object" && address !== null
    ? `http://127.0.0.1:${address.port}`
    : expect.fail("The test server has no port.");
};

const closeServer = (server: Readonly<Server>): Promise<void> =>
  new Promise((done) => {
    server.closeAllConnections();
    server.close(() => done());
  });

const stopped = async (): Promise<string> => {
  const server = createServer();
  const url = await listen(server);
  await closeServer(server);
  return url;
};

const hanging = async (): Promise<string> => {
  const server = createServer(() => undefined);
  running.push({ close: () => closeServer(server) });
  return listen(server);
};

const answering = async (body: string): Promise<string> => {
  const server = createServer((_, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(body);
  });
  running.push({ close: () => closeServer(server) });
  return listen(server);
};

const committed = async (leader: RunningVerifier, value: string): Promise<CommitteeResult> => {
  const result = await leader.submit(valueRequest(value));
  return result.isOk()
    ? result.value
    : expect.fail(`${result.error._tag}: ${result.error.message}`);
};

const digestOf = (value: string): Hex => {
  const digest = resultDigest(fieldsFor(GENESIS, value));
  return digest.isOk() ? digest.value : expect.fail(digest.error.message);
};

const signersOf = (result: CommitteeResult): ReadonlyArray<NodeId> =>
  result.signatures.map((signature) => signature.nodeId);

const allValid = (result: CommitteeResult): boolean =>
  result.signatures.every((signed) =>
    verify(
      hexToBytes(TEST_NODES[signed.nodeId - 1]?.publicKey ?? "0x"),
      hexToBytes(result.digest),
      hexToBytes(signed.signature),
    ),
  );

describe("the Leader and its co-signers", () => {
  it("produce a result with 3 signatures when all 3 nodes run", async () => {
    const { leader } = await startCommittee();
    const result = await committed(leader, "shield-1");
    expect(result.digest).toBe(digestOf("shield-1"));
    expect(result.fields).toEqual(fieldsFor(GENESIS, "shield-1"));
    expect(signersOf(result)).toEqual([1, 2, 3]);
    expect(allValid(result)).toBe(true);
  });

  it.each([2, 3] as const)("still get 2 signatures when node %i is stopped", async (down) => {
    const { leader } = await startCommittee({ nodes: { [down]: { url: await stopped() } } });
    const result = await committed(leader, "shield-1");
    expect(signersOf(result)).toEqual([1, down === 2 ? 3 : 2]);
    expect(allValid(result)).toBe(true);
  });

  it("still get 2 signatures when a co-signer does not answer in time", async () => {
    const { leader } = await startCommittee({
      timeoutMs: 300,
      nodes: { 3: { url: await hanging() } },
    });
    const result = await committed(leader, "shield-1");
    expect(signersOf(result)).toEqual([1, 2]);
  });

  it("leave out a co-signer whose signature is not valid", async () => {
    const forged = JSON.stringify({
      nodeId: 3,
      nonce: "0",
      digest: digestOf("shield-1"),
      signature: `0x${"ab".repeat(3309)}`,
    });
    const { leader } = await startCommittee({ nodes: { 3: { url: await answering(forged) } } });
    const result = await committed(leader, "shield-1");
    expect(signersOf(result)).toEqual([1, 2]);
  });

  it("leave out a co-signer that cannot recompute the result", async () => {
    const otherView = fakePool({ root: `0x${"07".repeat(48)}`, nonce: 0n });
    const { leader } = await startCommittee({ nodes: { 3: { build: otherView.build } } });
    const result = await committed(leader, "shield-1");
    expect(signersOf(result)).toEqual([1, 2]);
  });

  it("give no result, and the Leader does not sign, when no co-signer signs", async () => {
    const { leader } = await startCommittee({
      nodes: { 2: { url: await stopped() }, 3: { url: await stopped() } },
    });
    const result = await leader.submit(valueRequest("shield-1"));
    expect(result.isErr() && result.error).toMatchObject({
      _tag: "NotEnoughSignaturesError",
      nonce: 0n,
      refusals: [
        { nodeId: 2, reason: "Unreachable" },
        { nodeId: 3, reason: "Unreachable" },
      ],
    });
    const health = await fetch(`http://127.0.0.1:${leader.port}/health`);
    expect(await health.json()).toMatchObject({ lastNonce: null });
  });

  it("follow the Leader that the config names", async () => {
    const { leader, nodes } = await startCommittee({ leaderId: 2 });
    const result = await committed(leader, "shield-1");
    expect(signersOf(result)).toEqual([1, 2, 3]);
    const fromNode1 = await nodes[1]?.submit(valueRequest("shield-2"));
    expect(fromNode1?.isErr() && fromNode1.error).toMatchObject({
      _tag: "NotLeaderNodeError",
      nodeId: 1,
      leaderId: 2,
    });
  });

  it("handle one result at a time and start the next one only after the last one lands", async () => {
    const pool = fakePool();
    const landings: Array<() => void> = [];
    const land: ResultServices["land"] = (result) =>
      new Promise((done) => {
        landings.push(() => {
          pool.land(result);
          done(Result.ok());
        });
      });
    const { leader } = await startCommittee({ pool, land });
    const first = leader.submit(valueRequest("shield-1"));
    const second = leader.submit(valueRequest("shield-2"));
    await expect.poll(() => landings.length).toBe(1);
    await new Promise((done) => {
      setTimeout(done, 100);
    });
    expect(landings.length).toBe(1);
    landings[0]?.();
    await expect.poll(() => landings.length).toBe(2);
    landings[1]?.();
    const [a, b] = await Promise.all([first, second]);
    expect(a.isOk() && a.value.fields.nonce).toBe(0n);
    expect(b.isOk() && b.value.fields.nonce).toBe(1n);
    expect(b.isOk() && a.isOk() && b.value.fields.oldRoot).toBe(a.isOk() && a.value.fields.newRoot);
  });

  it("land the last result again before the Leader builds the next one", async () => {
    const pool = fakePool();
    let failNext = true;
    const landed: Array<bigint> = [];
    const land: ResultServices["land"] = (result) => {
      if (failNext) {
        failNext = false;
        return Promise.resolve(
          Result.err(new ResultNotLandedError({ nonce: result.fields.nonce, message: "not yet" })),
        );
      }
      landed.push(result.fields.nonce);
      pool.land(result);
      return Promise.resolve(Result.ok());
    };
    const { leader } = await startCommittee({ pool, land });
    const first = await leader.submit(valueRequest("shield-1"));
    expect(first.isErr() && first.error._tag).toBe("ResultNotLandedError");
    const second = await committed(leader, "shield-2");
    expect(landed).toEqual([0n, 1n]);
    expect(second.fields.nonce).toBe(1n);
  });
});
