import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { Result } from "better-result";
import { expect } from "vite-plus/test";
import {
  buildTransact,
  libraryVerifyProof,
  libraryVerifyUnshieldProof,
  loadVerifyConfig,
  startVerifier,
  verifyRequestInput,
} from "../src/index.ts";
import type {
  NodeId,
  RunningVerifier,
  TransactDeps,
  VerifierStartError,
  VerifyProof,
  VerifyRequest,
  VerifyUnshieldProof,
} from "../src/index.ts";
import { TEST_NODES, verifierEnv } from "./committee-keys.ts";
import { stopped } from "./committee-nodes.ts";
import type { FakeTransactChain } from "./private-sends.ts";

const SCRATCH = join(import.meta.dirname, "..", ".vitest", "verify");

const running: Array<{ readonly close: () => Promise<void> }> = [];
const folders: Array<string> = [];

export const stopNodes = async (): Promise<void> => {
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

export type StarkCounter = {
  readonly verifyProof: VerifyProof;
  readonly verifyUnshieldProof: VerifyUnshieldProof;
  readonly calls: () => number;
};

export const starkCounter = (): StarkCounter => {
  let calls = 0;
  return {
    verifyProof: (parameters) => {
      calls += 1;
      return libraryVerifyProof(parameters);
    },
    verifyUnshieldProof: (parameters) => {
      calls += 1;
      return libraryVerifyUnshieldProof(parameters);
    },
    calls: () => calls,
  };
};

export type VerifyCommittee = {
  readonly urls: readonly [string, string, string];
  readonly nodes: readonly [RunningVerifier, RunningVerifier, RunningVerifier];
  readonly starks: readonly [StarkCounter, StarkCounter, StarkCounter];
};

const UNUSED_URL = "http://127.0.0.1:9";

const launchNode = async (
  nodeId: NodeId,
  urls: ReadonlyArray<string>,
  fake: FakeTransactChain,
  stark: StarkCounter,
  env: Readonly<Record<string, string>>,
): Promise<Result<RunningVerifier, VerifierStartError>> => {
  const node = TEST_NODES[nodeId - 1] ?? expect.fail(`No test node ${nodeId}`);
  const nodeEnv = verifierEnv(node, {
    VERIFIER_NODE_URLS: urls.join(","),
    VERIFIER_NONCE_FILE: await nonceFile(),
    VERIFIER_COSIGN_TIMEOUT_MS: "20000",
    ...env,
  });
  const limits = loadVerifyConfig(nodeEnv).unwrap();
  const transact: TransactDeps = {
    chain: fake.chain,
    networkFee: limits.networkFee,
    maxProofBytes: limits.maxProofBytes,
    verifyProof: stark.verifyProof,
    verifyUnshieldProof: stark.verifyUnshieldProof,
  };
  const started = await startVerifier(
    nodeEnv,
    {
      build: buildTransact(transact),
      land: (result) => {
        fake.land(result.fields);
        return Promise.resolve(Result.ok());
      },
    },
    { transact },
  );
  if (started.isOk()) {
    running.push(started.value);
  }
  return started;
};

const keepStarted = (started: Result<RunningVerifier, VerifierStartError>): RunningVerifier =>
  started.isOk() ? started.value : expect.fail(started.error.message);

const stopNode = async (node: RunningVerifier): Promise<void> => {
  running.splice(running.indexOf(node), 1);
  await node.close();
};

const LEADER_PORT_TRIES = 5;

const startCommitteeWith = async (
  fake: FakeTransactChain,
  env: Readonly<Record<string, string>>,
  starks: readonly [StarkCounter, StarkCounter, StarkCounter],
  triesLeft: number,
): Promise<VerifyCommittee> => {
  const [stark1, stark2, stark3] = starks;
  const leaderUrl = await stopped();
  const urls: Array<string> = [leaderUrl, UNUSED_URL, UNUSED_URL];
  const node2 = keepStarted(await launchNode(2, urls, fake, stark2, env));
  urls[1] = `http://127.0.0.1:${node2.port}`;
  const node3 = keepStarted(await launchNode(3, urls, fake, stark3, env));
  urls[2] = `http://127.0.0.1:${node3.port}`;
  const leader = await launchNode(1, urls, fake, stark1, {
    ...env,
    PORT: new URL(leaderUrl).port,
  });
  if (leader.isErr() && leader.error._tag === "ListenError" && triesLeft > 1) {
    await Promise.all([stopNode(node2), stopNode(node3)]);
    return startCommitteeWith(fake, env, starks, triesLeft - 1);
  }
  const node1 = keepStarted(leader);
  const [url1 = "", url2 = "", url3 = ""] = urls;
  return { urls: [url1, url2, url3], nodes: [node1, node2, node3], starks };
};

export const startVerifyCommittee = (
  fake: FakeTransactChain,
  env: Readonly<Record<string, string>> = {},
): Promise<VerifyCommittee> =>
  startCommitteeWith(
    fake,
    env,
    [starkCounter(), starkCounter(), starkCounter()],
    LEADER_PORT_TRIES,
  );

export type Reply = {
  readonly status: number;
  readonly body: unknown;
};

const reply = async (response: Readonly<Pick<Response, "status" | "json">>): Promise<Reply> => ({
  status: response.status,
  body: await response.json(),
});

export const postVerify = async (
  url: string,
  request: VerifyRequest,
  headers: Readonly<Record<string, string>> = {},
): Promise<Reply> =>
  reply(
    await fetch(`${url}/verify`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(verifyRequestInput(request)),
    }),
  );

export const postRaw = async (
  url: string,
  body: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<Reply> =>
  reply(
    await fetch(`${url}/verify`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body,
    }),
  );

export const getStatus = async (url: string, proofHash: string): Promise<Reply> =>
  reply(await fetch(`${url}/status/${proofHash}`));
