import { join } from "node:path";
import { screeningDigest } from "@ghostbags/crypto";
import { Result } from "better-result";
import {
  chainSender,
  loadRelayerConfig,
  logOutcome,
  nodeKeyFromSeed,
  poolCall,
  runRelayer,
  screenerKeyFromSeed,
  startArchive,
  startIndexer,
  startPoolVerifier,
  startRelayer,
  startScreener,
} from "@ghostbags/network";
import type {
  PendingResult,
  RunningService,
  SendResult,
  SendScreeningBatch,
} from "@ghostbags/network";
import type { Address, Hex } from "viem";
import { bytesToHex, decodeAbiParameters, hexToBytes } from "viem";
import type { E2eStepError } from "./errors.ts";
import { stepFailed } from "./errors.ts";

export type SignedMessage = {
  readonly publicKey: Hex;
  readonly signature: Hex;
  readonly message: Hex;
};

export type SignatureGate = ((signed: SignedMessage) => Promise<void>) | undefined;

export type ServiceKeys = {
  readonly verifierSeeds: readonly [Hex, Hex, Hex];
  readonly screenerSeed: Hex;
  readonly screenerSenderKey: Hex;
  readonly relayerKey: Hex;
};

export type ServicesSettings = {
  readonly rpcUrl: string;
  readonly chainId: bigint;
  readonly pool: { readonly address: Address; readonly fromBlock: bigint };
  readonly directory: { readonly address: Address; readonly fromBlock: bigint };
  readonly firstPort: number;
  readonly folder: string;
  readonly keys: ServiceKeys;
  readonly sanctioned: ReadonlyArray<Address>;
  readonly pollMs: number;
  readonly gate: SignatureGate;
};

export type ServiceUrls = {
  readonly verifiers: readonly [string, string, string];
  readonly relayer: string;
  readonly screener: string;
  readonly indexer: string;
  readonly archive: string;
};

export type RunningServices = {
  readonly urls: ServiceUrls;
  readonly stopNode: (index: 0 | 1 | 2) => Promise<void>;
  readonly startNode: (index: 0 | 1 | 2) => Promise<Result<void, E2eStepError>>;
  readonly stopScreener: () => Promise<void>;
  readonly startScreener: () => Promise<Result<void, E2eStepError>>;
  readonly close: () => Promise<void>;
};

export const committeePublicKeys = (seeds: readonly [Hex, Hex, Hex]): readonly [Hex, Hex, Hex] => {
  const [first, second, third] = seeds.map((seed) =>
    bytesToHex(nodeKeyFromSeed(hexToBytes(seed)).publicKey),
  );
  return first === undefined || second === undefined || third === undefined
    ? ["0x", "0x", "0x"]
    : [first, second, third];
};

export const screenerPublicKey = (seed: Hex): Hex =>
  screenerKeyFromSeed(hexToBytes(seed)).publicKey;

const url = (port: number): string => `http://127.0.0.1:${port}`;

const portsFrom = (first: number) => ({
  verifiers: [first, first + 1, first + 2] as const,
  relayer: first + 3,
  screener: first + 4,
  indexer: first + 5,
  archive: first + 6,
});

const started = async <Service>(
  name: string,
  start: () => Promise<Result<Service, { readonly message: string }>>,
): Promise<Result<Service, E2eStepError>> =>
  (await start()).mapError((error) =>
    stepFailed(`The ${name} did not start: ${error.message}`, error),
  );

const gatedResults =
  (gate: SignatureGate) =>
  (send: SendResult): SendResult =>
  async (result: PendingResult) => {
    for (const signed of result.signatures) {
      await gate?.({
        publicKey: signed.publicKey,
        signature: signed.signature,
        message: result.digest,
      });
    }
    return send(result);
  };

const gatedBatches =
  (gate: SignatureGate, chainId: bigint, pool: Address) =>
  (send: SendScreeningBatch): SendScreeningBatch =>
  async (plan, signature) => {
    const [publicKey, mlDsaSignature] = decodeAbiParameters(
      [{ type: "bytes" }, { type: "bytes" }],
      signature,
    );
    const message = screeningDigest({
      chainId,
      pool,
      decision: plan.decision,
      shieldIds: plan.shieldIds,
    });
    if (message.isOk()) {
      await gate?.({ publicKey, signature: mlDsaSignature, message: message.value });
    }
    return send(plan, signature);
  };

const verifierEnv = (settings: ServicesSettings, index: 0 | 1 | 2, urls: ServiceUrls) => ({
  VERIFIER_NODE_ID: String(index + 1),
  VERIFIER_MLDSA_KEY: settings.keys.verifierSeeds[index],
  VERIFIER_COMMITTEE_PUBLIC_KEYS: committeePublicKeys(settings.keys.verifierSeeds).join(","),
  VERIFIER_NODE_URLS: urls.verifiers.join(","),
  VERIFIER_NONCE_FILE: join(settings.folder, `nonce-${index + 1}.json`),
  VERIFIER_POOL_ADDRESS: settings.pool.address,
  VERIFIER_POOL_FROM_BLOCK: settings.pool.fromBlock.toString(),
  VERIFIER_POLL_MS: String(settings.pollMs),
  VERIFIER_COSIGN_TIMEOUT_MS: "30000",
  VERIFIER_VERIFY_WAIT_MS: "30000",
  VERIFIER_RATE_LIMIT: "1000",
  VERIFIER_ARCHIVE_URL: urls.archive,
  RPC_URL: settings.rpcUrl,
  HOST: "127.0.0.1",
  PORT: new URL(urls.verifiers[index]).port,
});

const relayerEnv = (settings: ServicesSettings, urls: ServiceUrls) => ({
  RELAYER_KEY: settings.keys.relayerKey,
  RELAYER_FEED_URLS: [urls.verifiers[0], urls.verifiers[2]].join(","),
  RELAYER_POOL_ADDRESS: settings.pool.address,
  RELAYER_RETRY_MS: "200",
  RPC_URL: settings.rpcUrl,
  HOST: "127.0.0.1",
  PORT: new URL(urls.relayer).port,
});

const screenerEnv = (settings: ServicesSettings, urls: ServiceUrls) => ({
  SCREENER_MLDSA_KEY: settings.keys.screenerSeed,
  SCREENER_SENDER_KEY: settings.keys.screenerSenderKey,
  SCREENER_POOL_ADDRESS: settings.pool.address,
  SCREENER_SANCTIONS_URL: "http://sanctions.invalid/sdn.xml",
  SCREENER_POLL_MS: String(settings.pollMs),
  RPC_URL: settings.rpcUrl,
  HOST: "127.0.0.1",
  PORT: new URL(urls.screener).port,
});

const indexerEnv = (settings: ServicesSettings, urls: ServiceUrls) => ({
  INDEXER_DIRECTORY_ADDRESS: settings.directory.address,
  INDEXER_DIRECTORY_FROM_BLOCK: settings.directory.fromBlock.toString(),
  INDEXER_POOL_ADDRESS: settings.pool.address,
  INDEXER_POOL_FROM_BLOCK: settings.pool.fromBlock.toString(),
  INDEXER_POLL_MS: String(settings.pollMs),
  RPC_URL: settings.rpcUrl,
  HOST: "127.0.0.1",
  PORT: new URL(urls.indexer).port,
});

const archiveEnv = (settings: ServicesSettings, urls: ServiceUrls) => ({
  ARCHIVE_COMMITTEE_PUBLIC_KEYS: committeePublicKeys(settings.keys.verifierSeeds).join(","),
  ARCHIVE_COPY_1_DIR: join(settings.folder, "proofs-1"),
  ARCHIVE_COPY_2_DIR: join(settings.folder, "proofs-2"),
  HOST: "127.0.0.1",
  PORT: new URL(urls.archive).port,
});

type ServiceName =
  | "archive"
  | "indexer"
  | "verifier-1"
  | "verifier-2"
  | "verifier-3"
  | "relayer"
  | "screener";

const NODE_NAMES = ["verifier-1", "verifier-2", "verifier-3"] as const;

const startRelayerService = (
  settings: ServicesSettings,
  urls: ServiceUrls,
): Promise<Result<RunningService, E2eStepError>> => {
  const env = relayerEnv(settings, urls);
  if (settings.gate === undefined) {
    return started("relayer", () => startRelayer(env));
  }
  const config = loadRelayerConfig(env);
  if (config.isErr()) {
    return Promise.resolve(
      Result.err(stepFailed(`The relayer did not start: ${config.error.message}`)),
    );
  }
  const send = chainSender({
    rpcUrl: settings.rpcUrl,
    account: config.value.account,
    call: poolCall,
  });
  return started("relayer", () =>
    runRelayer(config.value, gatedResults(settings.gate)(send), logOutcome),
  );
};

const startNode = (
  settings: ServicesSettings,
  urls: ServiceUrls,
  index: 0 | 1 | 2,
): Promise<Result<RunningService, E2eStepError>> =>
  started(NODE_NAMES[index], () => startPoolVerifier(verifierEnv(settings, index, urls)));

const startScreenerService = (
  settings: ServicesSettings,
  urls: ServiceUrls,
): Promise<Result<RunningService, E2eStepError>> =>
  started("screener", () =>
    startScreener(screenerEnv(settings, urls), {
      fetchText: () => Promise.resolve(new Response(JSON.stringify(settings.sanctioned))),
      ...(settings.gate === undefined
        ? null
        : { wrapSend: gatedBatches(settings.gate, settings.chainId, settings.pool.address) }),
    }),
  );

const serviceUrls = (first: number): ServiceUrls => {
  const ports = portsFrom(first);
  return {
    verifiers: [url(ports.verifiers[0]), url(ports.verifiers[1]), url(ports.verifiers[2])],
    relayer: url(ports.relayer),
    screener: url(ports.screener),
    indexer: url(ports.indexer),
    archive: url(ports.archive),
  };
};

export const startServices = async (
  settings: ServicesSettings,
): Promise<Result<RunningServices, E2eStepError>> => {
  const urls = serviceUrls(settings.firstPort);
  const live = new Map<ServiceName, RunningService>();
  const keep =
    (name: ServiceName) =>
    (service: RunningService): void => {
      live.set(name, service);
    };
  const stop = async (name: ServiceName): Promise<void> => {
    const service = live.get(name);
    live.delete(name);
    await service?.close();
  };
  const closeAll = async (): Promise<void> => {
    await Promise.all([...live.keys()].map(stop));
  };
  const startAll = await Result.gen(async function* () {
    keep("archive")(
      yield* Result.await(started("archive", () => startArchive(archiveEnv(settings, urls)))),
    );
    keep("indexer")(
      yield* Result.await(started("indexer", () => startIndexer(indexerEnv(settings, urls)))),
    );
    for (const index of [1, 2, 0] as const) {
      keep(NODE_NAMES[index])(yield* Result.await(startNode(settings, urls, index)));
    }
    keep("relayer")(yield* Result.await(startRelayerService(settings, urls)));
    keep("screener")(yield* Result.await(startScreenerService(settings, urls)));
    return Result.ok(undefined);
  });
  if (startAll.isErr()) {
    await closeAll();
    return Result.err(startAll.error);
  }
  return Result.ok({
    urls,
    stopNode: (index) => stop(NODE_NAMES[index]),
    startNode: async (index) =>
      (await startNode(settings, urls, index)).map(keep(NODE_NAMES[index])),
    stopScreener: () => stop("screener"),
    startScreener: async () => (await startScreenerService(settings, urls)).map(keep("screener")),
    close: closeAll,
  });
};
