import { mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { Result } from "better-result";
import type { GhostChain } from "@ghostbags/sdk/chains";
import { xLayerTestnet } from "@ghostbags/sdk/chains";
import type { Address, Hex } from "viem";
import { concatHex, createTestClient, encodeAbiParameters, http, keccak256 } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { startAnvil } from "./anvil.ts";
import { chainReader, mintTokens, sendOkb } from "./chain.ts";
import type { LocalConfig } from "./config.ts";
import {
  addressArgs,
  deployContract,
  ghostAdminArgs,
  ML_DSA_65_PRECOMPILE,
  readArtifact,
} from "./contracts.ts";
import type { Deployment } from "./contracts.ts";
import { committeePublicKeys, screenerPublicKey, startServices } from "./services.ts";
import type { SignedMessage } from "./services.ts";
import type { Stack, Wallet } from "./stack.ts";
import { transactionRecorder } from "./stack.ts";
import type { E2eStepError } from "./errors.ts";
import { stepFailed } from "./errors.ts";

export const LOCAL_KEYS = {
  funder: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  relayer: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  screenerSender: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  verifierSeeds: [`0x${"a1".repeat(32)}`, `0x${"a2".repeat(32)}`, `0x${"a3".repeat(32)}`],
  screenerSeed: `0x${"5c".repeat(32)}`,
} as const;

const LOCAL_CHAIN_ID = 31_337;
const WALLET_GAS: bigint = 10n ** 18n;
const ADMIN_PUBLIC_KEY: Hex = `0x${"ad".repeat(32)}`;

const stubSlot = (signed: SignedMessage): Hex =>
  keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "uint256" }],
      [keccak256(concatHex([signed.publicKey, signed.signature, signed.message])), 0n],
    ),
  );

const testClient = (rpcUrl: string) => createTestClient({ mode: "anvil", transport: http(rpcUrl) });

const acceptOnStub =
  (rpcUrl: string) =>
  async (signed: SignedMessage): Promise<void> => {
    await testClient(rpcUrl).setStorageAt({
      address: ML_DSA_65_PRECOMPILE,
      index: stubSlot(signed),
      value: `0x${"1".padStart(64, "0")}`,
    });
  };

const installStub = async (rpcUrl: string): Promise<Result<void, E2eStepError>> => {
  const stub = await readArtifact("PrecompileStub.sol", "PrecompileStub");
  if (stub.isErr()) {
    return stub;
  }
  return (
    await Result.tryPromise(() =>
      testClient(rpcUrl).setCode({
        address: ML_DSA_65_PRECOMPILE,
        bytecode: stub.value.deployedBytecode,
      }),
    )
  ).mapError((error) => stepFailed("anvil did not take the precompile stub.", error.cause));
};

const waitUntilOnAnvil =
  (rpcUrl: string) =>
  async (timestamp: bigint): Promise<Result<void, E2eStepError>> =>
    (
      await Result.tryPromise(async () => {
        const latest = await chainReader(rpcUrl).getBlock();
        if (latest.timestamp < timestamp) {
          await testClient(rpcUrl).increaseTime({ seconds: Number(timestamp - latest.timestamp) });
          await testClient(rpcUrl).mine({ blocks: 1 });
        }
      })
    ).mapError((error) => stepFailed("anvil did not move the chain time.", error.cause));

type LocalContracts = {
  readonly token: Deployment;
  readonly ghostPass: Deployment;
  readonly ghostDirectory: Deployment;
  readonly ghostPool: Deployment;
};

const deployLocalContracts = (
  rpcUrl: string,
  refundDelay: number,
): Promise<Result<LocalContracts, E2eStepError>> =>
  Result.gen(async function* () {
    const deploy = (source: string, contract: string, args?: Hex) =>
      deployContract(rpcUrl, LOCAL_KEYS.funder, {
        source,
        contract,
        ...(args === undefined ? null : { args }),
      });
    const token = yield* Result.await(deploy("TestToken.sol", "TestToken"));
    const ghostPass = yield* Result.await(deploy("GhostPass.sol", "GhostPass"));
    const ghostDirectory = yield* Result.await(deploy("GhostDirectory.sol", "GhostDirectory"));
    const admin = yield* Result.await(
      deploy(
        "GhostAdmin.sol",
        "GhostAdmin",
        ghostAdminArgs({
          token: token.address,
          adminPublicKey: ADMIN_PUBLIC_KEY,
          committeePublicKeys: committeePublicKeys(LOCAL_KEYS.verifierSeeds),
          screenerPublicKey: screenerPublicKey(LOCAL_KEYS.screenerSeed),
          refundDelay,
          protocolFeeRecipient: privateKeyToAccount(LOCAL_KEYS.funder).address,
        }),
      ),
    );
    const verifier = yield* Result.await(
      deploy("CommitteeVerifier.sol", "CommitteeVerifier", addressArgs([admin.address])),
    );
    const ghostPool = yield* Result.await(
      deploy(
        "GhostPool.sol",
        "GhostPool",
        addressArgs([admin.address, ghostPass.address, verifier.address]),
      ),
    );
    return Result.ok({ token, ghostPass, ghostDirectory, ghostPool });
  });

const localChain = (contracts: LocalContracts, rpcUrl: string): GhostChain => ({
  ...xLayerTestnet,
  id: LOCAL_CHAIN_ID,
  name: "Local chain",
  rpcUrls: { default: { http: [rpcUrl] } },
  blockExplorers: { default: { name: "None", url: "local" } },
  contracts: {
    ghostPass: { address: contracts.ghostPass.address },
    ghostDirectory: {
      address: contracts.ghostDirectory.address,
      blockCreated: Number(contracts.ghostDirectory.blockNumber),
    },
    ghostPool: {
      address: contracts.ghostPool.address,
      blockCreated: Number(contracts.ghostPool.blockNumber),
    },
  },
});

const newLocalWallet =
  (rpcUrl: string, token: Address) =>
  async (tokens: bigint): Promise<Result<Wallet, E2eStepError>> => {
    const key = generatePrivateKey();
    const { address } = privateKeyToAccount(key);
    const funded = await sendOkb(rpcUrl, LOCAL_KEYS.funder, address, WALLET_GAS);
    if (funded.isErr()) {
      return funded;
    }
    if (tokens > 0n) {
      const minted = await mintTokens(rpcUrl, LOCAL_KEYS.funder, token, address, tokens);
      if (minted.isErr()) {
        return minted;
      }
    }
    return Result.ok({ address, key });
  };

export const startLocalStack = async (
  config: LocalConfig,
  folder: string,
): Promise<Result<Stack, E2eStepError>> => {
  const anvil = await startAnvil(config.anvilPort);
  if (anvil.isErr()) {
    return anvil;
  }
  const { rpcUrl } = anvil.value;
  const ready = await Result.gen(async function* () {
    yield* Result.await(installStub(rpcUrl));
    const contracts = yield* Result.await(deployLocalContracts(rpcUrl, config.refundDelay));
    const newWallet = newLocalWallet(rpcUrl, contracts.token.address);
    const listedWallet = yield* Result.await(newWallet(10_000_000n));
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
        rpcUrl,
        chainId: BigInt(LOCAL_CHAIN_ID),
        pool: { address: contracts.ghostPool.address, fromBlock: contracts.ghostPool.blockNumber },
        directory: {
          address: contracts.ghostDirectory.address,
          fromBlock: contracts.ghostDirectory.blockNumber,
        },
        firstPort: config.servicePort,
        folder: servicesFolder,
        keys: {
          verifierSeeds: LOCAL_KEYS.verifierSeeds,
          screenerSeed: LOCAL_KEYS.screenerSeed,
          screenerSenderKey: LOCAL_KEYS.screenerSender,
          relayerKey: LOCAL_KEYS.relayer,
        },
        sanctioned: [listedWallet.address],
        pollMs: 100,
        gate: acceptOnStub(rpcUrl),
      }),
    );
    return Result.ok({ contracts, newWallet, listedWallet, services });
  });
  if (ready.isErr()) {
    await anvil.value.stop();
    return ready;
  }
  const { contracts, newWallet, listedWallet, services } = ready.value;
  const chain = localChain(contracts, rpcUrl);
  return Result.ok({
    network: "local",
    chain,
    rpcUrl,
    token: contracts.token.address,
    indexerUrl: services.urls.indexer,
    verifierUrls: services.urls.verifiers,
    refundDelay: config.refundDelay,
    maxWaitSeconds: Number.POSITIVE_INFINITY,
    newWallet,
    listedWallet,
    acceptSignature: acceptOnStub(rpcUrl),
    waitUntil: waitUntilOnAnvil(rpcUrl),
    nodes: { stop: services.stopNode, start: services.startNode },
    screener: { stop: services.stopScreener, start: services.startScreener },
    canRegisterApps: true,
    ...transactionRecorder(chain),
    close: async () => {
      await services.close();
      await anvil.value.stop();
    },
  });
};
