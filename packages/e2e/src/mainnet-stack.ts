import { Result } from "better-result";
import { privateKeyToAccount } from "viem/accounts";
import { chainReader, tokenBalance } from "./chain.ts";
import type { MainnetConfig } from "./config.ts";
import type { Stack, Wallet } from "./stack.ts";
import { transactionRecorder } from "./stack.ts";
import type { E2eStepError } from "./errors.ts";
import { stepFailed } from "./errors.ts";

const userWallet =
  (config: MainnetConfig, wallet: Wallet) =>
  async (tokens: bigint): Promise<Result<Wallet, E2eStepError>> => {
    const read = await Result.tryPromise(() =>
      tokenBalance(config.rpcUrl, config.token, wallet.address),
    );
    if (read.isErr()) {
      return Result.err(stepFailed("The mainnet RPC did not give the token balance.", read.error));
    }
    return read.value < tokens
      ? Result.err(
          stepFailed(
            `The mainnet test account has ${read.value} token base units and the next step needs ${tokens}.`,
          ),
        )
      : Result.ok(wallet);
  };

export const startMainnetStack = async (
  config: MainnetConfig,
): Promise<Result<Stack, E2eStepError>> => {
  const chainId = await Result.tryPromise(() => chainReader(config.rpcUrl).getChainId());
  if (chainId.isErr() || chainId.value !== config.chain.id) {
    return Result.err(stepFailed(`The mainnet RPC is not chain ${config.chain.id}.`));
  }
  const wallet = { address: privateKeyToAccount(config.userKey).address, key: config.userKey };
  return Result.ok({
    network: "mainnet",
    chain: config.chain,
    rpcUrl: config.rpcUrl,
    token: config.token,
    indexerUrl: config.indexerUrl,
    verifierUrls: config.verifierUrls,
    refundDelay: 0,
    maxWaitSeconds: 0,
    newWallet: userWallet(config, wallet),
    listedWallet: undefined,
    acceptSignature: () => Promise.resolve(),
    waitUntil: () =>
      Promise.resolve(Result.err(stepFailed("The mainnet run does not wait for chain time."))),
    nodes: undefined,
    screener: undefined,
    canRegisterApps: false,
    ...transactionRecorder(config.chain),
    close: () => Promise.resolve(),
  });
};
