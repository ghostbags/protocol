import { Result } from "better-result";
import { privateKeyToAccount } from "viem/accounts";
import { chainReader, tokenBalance } from "./chain.ts";
import type { MainnetConfig } from "./config.ts";
import type { Stack, Wallet } from "./stack.ts";
import { transactionRecorder } from "./stack.ts";

const userWallet =
  (config: MainnetConfig, wallet: Wallet) =>
  async (tokens: bigint): Promise<Result<Wallet, string>> => {
    const balance = await tokenBalance(config.rpcUrl, config.token, wallet.address);
    return balance < tokens
      ? Result.err(
          `The mainnet test account has ${balance} token base units and the next step needs ${tokens}.`,
        )
      : Result.ok(wallet);
  };

export const startMainnetStack = async (config: MainnetConfig): Promise<Result<Stack, string>> => {
  const chainId = await Result.tryPromise(() => chainReader(config.rpcUrl).getChainId());
  if (chainId.isErr() || chainId.value !== config.chain.id) {
    return Result.err(`The mainnet RPC is not chain ${config.chain.id}.`);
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
    waitUntil: () => Promise.resolve(Result.err("The mainnet run does not wait for chain time.")),
    nodes: undefined,
    screener: undefined,
    canRegisterApps: false,
    ...transactionRecorder(config.chain),
    close: () => Promise.resolve(),
  });
};
