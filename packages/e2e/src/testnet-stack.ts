import { mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Result } from "better-result";
import type { GhostChain } from "@ghostbags/sdk/chains";
import { xLayerTestnet } from "@ghostbags/sdk/chains";
import type { Address } from "viem";
import { formatEther, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  chainReader,
  chainWallet,
  mintTokens,
  sendAndWait,
  sendOkb,
  tokenBalance,
} from "./chain.ts";
import type { TestnetConfig } from "./config.ts";
import { addressArgs, deployContract, fixedPoolSettingsArgs, readDeployment } from "./contracts.ts";
import type { Deployment } from "./contracts.ts";
import { screenerPublicKey, startServices } from "./services.ts";
import type { Stack, Wallet } from "./stack.ts";
import { transactionRecorder } from "./stack.ts";
import type { E2eStepError } from "./errors.ts";
import { stepFailed } from "./errors.ts";

export const TESTNET_CHAIN_ID = 1952;
export const MIN_DEPLOYER_BALANCE = parseEther("0.05");
export const PLANNED_SPEND = parseEther("0.01");
const WALLET_OKB = parseEther("0.0005");
const SCREENER_OKB = parseEther("0.001");
const MAX_WAIT_SECONDS = 300;
const TRANSFER_GAS = 21_000n;
const CHAIN_TIME_MARGIN = 3n;

type RunPool = {
  readonly token: Address;
  readonly ghostPool: Deployment;
  readonly settings: Deployment;
};

const requireTestnet = async (rpcUrl: string): Promise<Result<void, E2eStepError>> => {
  const chainId = await Result.tryPromise(() => chainReader(rpcUrl).getChainId());
  if (chainId.isErr()) {
    return Result.err(stepFailed("The testnet RPC does not answer."));
  }
  return chainId.value === TESTNET_CHAIN_ID
    ? Result.ok(undefined)
    : Result.err(
        stepFailed(`The testnet RPC is chain ${chainId.value}, not chain ${TESTNET_CHAIN_ID}.`),
      );
};

const requireDeployerBalance = async (
  rpcUrl: string,
  deployer: Address,
): Promise<Result<bigint, E2eStepError>> => {
  const read = await Result.tryPromise(() => chainReader(rpcUrl).getBalance({ address: deployer }));
  if (read.isErr()) {
    return Result.err(stepFailed("The testnet RPC did not give the deployer balance.", read.error));
  }
  const balance = read.value;
  return balance - PLANNED_SPEND < MIN_DEPLOYER_BALANCE
    ? Result.err(
        stepFailed(
          `The deployer has ${formatEther(balance)} OKB. The run needs up to ${formatEther(PLANNED_SPEND)} OKB and keeps at least ${formatEther(MIN_DEPLOYER_BALANCE)} OKB.`,
        ),
      )
    : Result.ok(balance);
};

const deployRunPool = (config: TestnetConfig): Promise<Result<RunPool, E2eStepError>> =>
  Result.gen(async function* () {
    const token = yield* Result.await(readDeployment(TESTNET_CHAIN_ID, "TestToken"));
    const verifier = yield* Result.await(readDeployment(TESTNET_CHAIN_ID, "CommitteeVerifier"));
    const ghostPass = yield* Result.await(readDeployment(TESTNET_CHAIN_ID, "GhostPass"));
    const settings = yield* Result.await(
      deployContract(config.rpcUrl, config.deployerKey, {
        source: "FixedPoolSettings.sol",
        contract: "FixedPoolSettings",
        args: fixedPoolSettingsArgs(token.address, {
          screenerPublicKey: screenerPublicKey(config.screenerSeed),
          refundDelay: config.refundDelay,
          protocolFeeRecipient: privateKeyToAccount(config.deployerKey).address,
        }),
      }),
    );
    const ghostPool = yield* Result.await(
      deployContract(config.rpcUrl, config.deployerKey, {
        source: "GhostPool.sol",
        contract: "GhostPool",
        args: addressArgs([settings.address, ghostPass.address, verifier.address]),
      }),
    );
    return Result.ok({ token: token.address, ghostPool, settings });
  });

const runChain = (pool: Deployment): GhostChain => ({
  ...xLayerTestnet,
  contracts: {
    ...xLayerTestnet.contracts,
    ghostPool: { address: pool.address, blockCreated: Number(pool.blockNumber) },
  },
});

const newTestnetWallet =
  (config: TestnetConfig, token: Address, keep: (wallet: Wallet) => void) =>
  async (tokens: bigint, okb: bigint = WALLET_OKB): Promise<Result<Wallet, E2eStepError>> => {
    const key = generatePrivateKey();
    const wallet = { address: privateKeyToAccount(key).address, key };
    keep(wallet);
    const funded = await sendOkb(config.rpcUrl, config.deployerKey, wallet.address, okb);
    if (funded.isErr()) {
      return funded;
    }
    if (tokens > 0n) {
      const minted = await mintTokens(
        config.rpcUrl,
        config.deployerKey,
        token,
        wallet.address,
        tokens,
      );
      if (minted.isErr()) {
        return minted;
      }
    }
    return waitUntilFunded(config.rpcUrl, token, wallet, { okb, tokens });
  };

const READ_AGAIN_MS = 1000;
const READ_ATTEMPTS = 30;

const waitUntilFunded = async (
  rpcUrl: string,
  token: Address,
  wallet: Wallet,
  funding: { readonly okb: bigint; readonly tokens: bigint },
): Promise<Result<Wallet, E2eStepError>> => {
  const reader = chainReader(rpcUrl);
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
    const read = await Result.tryPromise(() =>
      Promise.all([
        reader.getBalance({ address: wallet.address }),
        tokenBalance(rpcUrl, token, wallet.address),
      ]),
    );
    if (read.isOk() && read.value[0] >= funding.okb && read.value[1] >= funding.tokens) {
      return Result.ok(wallet);
    }
    await sleep(READ_AGAIN_MS);
  }
  return Result.err(stepFailed(`The RPC does not show the funds of ${wallet.address} yet.`));
};

const returnOkb = async (rpcUrl: string, wallet: Wallet, to: Address): Promise<void> => {
  const reader = chainReader(rpcUrl);
  const [balance, gasPrice] = await Promise.all([
    reader.getBalance({ address: wallet.address }),
    reader.getGasPrice(),
  ]);
  const fee = TRANSFER_GAS * gasPrice * 2n;
  if (balance <= fee) {
    return;
  }
  await sendAndWait(rpcUrl, () =>
    chainWallet(rpcUrl, wallet.key).sendTransaction({
      chain: null,
      to,
      value: balance - fee,
      gas: TRANSFER_GAS,
      gasPrice: gasPrice * 2n,
    }),
  );
};

const waitForChainTime =
  (rpcUrl: string) =>
  async (timestamp: bigint): Promise<Result<void, E2eStepError>> => {
    const reader = chainReader(rpcUrl);
    const chainTime = async (): Promise<bigint> => (await reader.getBlock()).timestamp;
    const start = await Result.tryPromise(chainTime);
    if (start.isErr()) {
      return Result.err(stepFailed("The testnet RPC did not give the chain time.", start.error));
    }
    if (timestamp - start.value > BigInt(MAX_WAIT_SECONDS)) {
      return Result.err(
        stepFailed(`The run waits at most ${MAX_WAIT_SECONDS} seconds for the chain time.`),
      );
    }
    for (;;) {
      const now = await Result.tryPromise(chainTime);
      if (now.isOk() && now.value >= timestamp + CHAIN_TIME_MARGIN) {
        return Result.ok(undefined);
      }
      await sleep(2000);
    }
  };

export const startTestnetStack = async (
  config: TestnetConfig,
  folder: string,
): Promise<Result<Stack, E2eStepError>> => {
  const deployer = privateKeyToAccount(config.deployerKey).address;
  const made: Array<Wallet> = [];
  const started = await Result.gen(async function* () {
    yield* Result.await(requireTestnet(config.rpcUrl));
    yield* Result.await(requireDeployerBalance(config.rpcUrl, deployer));
    const pool = yield* Result.await(deployRunPool(config));
    const newWallet = newTestnetWallet(config, pool.token, (wallet) => {
      made.push(wallet);
    });
    const screenerSender = yield* Result.await(newWallet(0n, SCREENER_OKB));
    const listedWallet = yield* Result.await(newWallet(1_000_000n));
    const servicesFolder = yield* Result.await(
      Result.tryPromise(async () => {
        await mkdir(folder, { recursive: true });
        return mkdtemp(join(folder, "services-"));
      }).then((made) =>
        made.mapError((error) =>
          stepFailed(`The run cannot make a folder in ${folder}.`, error.cause),
        ),
      ),
    );
    const services = yield* Result.await(
      startServices({
        rpcUrl: config.rpcUrl,
        chainId: BigInt(TESTNET_CHAIN_ID),
        pool: { address: pool.ghostPool.address, fromBlock: pool.ghostPool.blockNumber },
        directory: {
          address: xLayerTestnet.contracts.ghostDirectory.address,
          fromBlock: pool.ghostPool.blockNumber,
        },
        firstPort: config.servicePort,
        folder: servicesFolder,
        keys: {
          verifierSeeds: config.verifierSeeds,
          screenerSeed: config.screenerSeed,
          screenerSenderKey: screenerSender.key,
          relayerKey: config.relayerKey,
        },
        sanctioned: [listedWallet.address],
        pollMs: 2000,
        gate: undefined,
      }),
    );
    return Result.ok({ pool, newWallet, listedWallet, services });
  });
  const sweep = async (): Promise<void> => {
    for (const wallet of made) {
      await returnOkb(config.rpcUrl, wallet, deployer);
    }
  };
  if (started.isErr()) {
    await sweep();
    return started;
  }
  const { pool, newWallet, listedWallet, services } = started.value;
  const chain = runChain(pool.ghostPool);
  const recorder = transactionRecorder(chain);
  recorder.record("deploy FixedPoolSettings of the run pool", pool.settings.transactionHash);
  recorder.record("deploy GhostPool of the run", pool.ghostPool.transactionHash);
  return Result.ok({
    network: "testnet",
    chain,
    rpcUrl: config.rpcUrl,
    token: pool.token,
    indexerUrl: services.urls.indexer,
    verifierUrls: services.urls.verifiers,
    refundDelay: config.refundDelay,
    maxWaitSeconds: MAX_WAIT_SECONDS,
    newWallet: (tokens) => newWallet(tokens),
    listedWallet,
    acceptSignature: () => Promise.resolve(),
    waitUntil: waitForChainTime(config.rpcUrl),
    nodes: { stop: services.stopNode, start: services.startNode },
    screener: { stop: services.stopScreener, start: services.startScreener },
    canRegisterApps: true,
    ...recorder,
    close: async () => {
      await services.close();
      await sweep();
    },
  });
};
