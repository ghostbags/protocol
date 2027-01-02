import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { Result } from "better-result";
import { loadCryptoLibrary } from "@ghostbags/network";
import {
  createGhostClient,
  custom,
  fallback,
  http,
  loadCrypto,
  privateKeyWallet,
} from "@ghostbags/sdk";
import type { GhostClient } from "@ghostbags/sdk";
import type { Env } from "./config.ts";
import { readE2eConfig } from "./config.ts";
import { startLocalStack } from "./local-stack.ts";
import { startMainnetStack } from "./mainnet-stack.ts";
import type { Stack, Wallet } from "./stack.ts";
import { startTestnetStack } from "./testnet-stack.ts";
import type { E2eStepError } from "./errors.ts";
import { stepFailed } from "./errors.ts";

export const RUN_FOLDER = join(import.meta.dirname, "..", ".vitest");

const loadCryptoInNode = async (): Promise<Result<void, E2eStepError>> => {
  const library = await loadCryptoLibrary();
  if (library.isErr()) {
    return Result.err(stepFailed(library.error.message, library.error));
  }
  const sdk = createRequire(import.meta.resolve("@ghostbags/sdk"));
  return (
    await Result.tryPromise(() =>
      loadCrypto({ wasm: readFileSync(sdk.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) }),
    )
  ).mapError((error) =>
    stepFailed(`The crypto library did not load: ${String(error.cause)}`, error.cause),
  );
};

export const startStack = async (env: Env): Promise<Result<Stack, E2eStepError>> => {
  const config = readE2eConfig(env);
  if (config.isErr()) {
    return Result.err(stepFailed(config.error.message, config.error));
  }
  const loaded = await loadCryptoInNode();
  if (loaded.isErr()) {
    return loaded;
  }
  const folder = join(RUN_FOLDER, config.value.network);
  switch (config.value.network) {
    case "local":
      return startLocalStack(config.value, folder);
    case "testnet":
      return startTestnetStack(config.value, folder);
    case "mainnet":
      return startMainnetStack(config.value);
    default: {
      const never: never = config.value;
      return never;
    }
  }
};

export type ClientOptions = {
  readonly wallet?: Wallet;
  readonly appId?: number;
  readonly verifierUrls?: ReadonlyArray<string>;
};

export const ghostClient = (stack: Stack, options: ClientOptions = {}): GhostClient => {
  const rpc = http(stack.rpcUrl);
  return createGhostClient({
    chain: stack.chain,
    ...(options.appId === undefined ? null : { appId: options.appId }),
    transport:
      options.wallet === undefined ? rpc : custom(privateKeyWallet(options.wallet.key, rpc)),
    indexer: http(stack.indexerUrl),
    verifiers: fallback((options.verifierUrls ?? stack.verifierUrls).map((url) => http(url))),
  });
};
