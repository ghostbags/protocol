import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { join } from "node:path";
import { Result } from "better-result";
import { expect } from "vite-plus/test";
import { startVerifier } from "../src/index.ts";
import type {
  BuildResult,
  CommitteeResult,
  NodeId,
  ResultServices,
  RunningVerifier,
} from "../src/index.ts";
import { TEST_NODES, verifierEnv } from "./committee-keys.ts";
import { fakePool, valueRequest } from "./fake-pool.ts";
import type { FakePool } from "./fake-pool.ts";

const SCRATCH = join(import.meta.dirname, "..", ".vitest", "committee");

const running: Array<{ readonly close: () => Promise<void> }> = [];
const folders: Array<string> = [];

export const stopAll = async (): Promise<void> => {
  await Promise.all(running.splice(0).map((service) => service.close()));
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
};

const nonceFile = async (): Promise<string> => {
  await mkdir(SCRATCH, { recursive: true });
  const folder = await mkdtemp(join(SCRATCH, "node-"));
  folders.push(folder);
  return join(folder, "nonce.json");
};

const landOn =
  (pool: FakePool): ResultServices["land"] =>
  (result) => {
    pool.land(result);
    return Promise.resolve(Result.ok());
  };

export type NodePlan = {
  readonly build?: BuildResult;
  readonly url?: string;
};

export type CommitteeOptions = {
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
  file?: string,
): Promise<RunningVerifier> => {
  const node = TEST_NODES[nodeId - 1] ?? expect.fail(`No test node ${nodeId}`);
  const result = await startVerifier(
    verifierEnv(node, {
      VERIFIER_LEADER_ID: String(options.leaderId ?? 1),
      VERIFIER_NODE_URLS: urls.join(","),
      VERIFIER_NONCE_FILE: file ?? (await nonceFile()),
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

export const startCommittee = async (options: CommitteeOptions = {}) => {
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
  const leaderFile = await nonceFile();
  const startLeader = (services: ResultServices): Promise<RunningVerifier> =>
    startNode(leaderId, [url1, url2, url3], options, services, leaderFile);
  const leader = await startLeader(servicesOf(leaderId));
  nodes[leaderId] = leader;
  const restartLeader = async (land?: ResultServices["land"]): Promise<RunningVerifier> => {
    await leader.close();
    return startLeader({ build: servicesOf(leaderId).build, land: land ?? landOn(pool) });
  };
  return { leader, nodes, pool, restartLeader };
};

export const listen = async (server: Readonly<Server>): Promise<string> => {
  await new Promise<void>((done) => {
    server.listen(0, "127.0.0.1", () => done());
  });
  const address = server.address();
  return typeof address === "object" && address !== null
    ? `http://127.0.0.1:${address.port}`
    : expect.fail("The test server has no port.");
};

export const closeServer = (server: Readonly<Server>): Promise<void> =>
  new Promise((done) => {
    server.closeAllConnections();
    server.close(() => done());
  });

export const stopped = async (): Promise<string> => {
  const server = createServer();
  const url = await listen(server);
  await closeServer(server);
  return url;
};

export const hanging = async (): Promise<string> => {
  const server = createServer(() => undefined);
  running.push({ close: () => closeServer(server) });
  return listen(server);
};

export const answering = async (body: string): Promise<string> => {
  const server = createServer((_, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(body);
  });
  running.push({ close: () => closeServer(server) });
  return listen(server);
};

export const committed = async (
  leader: RunningVerifier,
  value: string,
): Promise<CommitteeResult> => {
  const result = await leader.submit(valueRequest(value));
  return result.isOk()
    ? result.value
    : expect.fail(`${result.error._tag}: ${result.error.message}`);
};
