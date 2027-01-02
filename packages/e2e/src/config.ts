import { Result, TaggedError } from "better-result";
import { xLayer } from "@ghostbags/sdk/chains";
import type { GhostChain } from "@ghostbags/sdk/chains";
import type { Address, Hex } from "viem";

export type Env = Readonly<Record<string, string | undefined>>;

export const SERVICE_PORT_COUNT = 7;
export const MAX_REFUND_DELAY = 86_400;
export const LOCAL_REFUND_DELAY = MAX_REFUND_DELAY;
export const TESTNET_REFUND_DELAY = 60;
export const TESTNET_RPC = "https://testrpc.xlayer.tech";
export const MAINNET_RPC = "https://rpc.xlayer.tech";

export const E2E_ENV = {
  network: "GHOSTBAGS_E2E_NETWORK",
  anvilPort: "ANVIL_PORT",
  servicePort: "E2E_SERVICE_PORT",
  refundDelay: "E2E_REFUND_DELAY",
  testnetRpc: "XLAYER_TESTNET_RPC",
  deployerKey: "TESTNET_DEPLOYER_KEY",
  relayerKey: "TESTNET_RELAYER_KEY",
  verifierSeeds: [
    "TESTNET_VERIFIER_1_MLDSA_KEY",
    "TESTNET_VERIFIER_2_MLDSA_KEY",
    "TESTNET_VERIFIER_3_MLDSA_KEY",
  ],
  screenerSeed: "TESTNET_SCREENER_MLDSA_KEY",
  mainnetRpc: "XLAYER_MAINNET_RPC",
  mainnetKey: "MAINNET_E2E_KEY",
  mainnetIndexer: "MAINNET_E2E_INDEXER_URL",
  mainnetVerifiers: "MAINNET_E2E_VERIFIER_URLS",
  mainnetToken: "MAINNET_E2E_TOKEN",
} as const;

export type LocalConfig = {
  readonly network: "local";
  readonly anvilPort: number;
  readonly servicePort: number;
  readonly refundDelay: number;
};

export type TestnetConfig = {
  readonly network: "testnet";
  readonly rpcUrl: string;
  readonly servicePort: number;
  readonly refundDelay: number;
  readonly deployerKey: Hex;
  readonly relayerKey: Hex;
  readonly verifierSeeds: readonly [Hex, Hex, Hex];
  readonly screenerSeed: Hex;
};

export type MainnetConfig = {
  readonly network: "mainnet";
  readonly chain: GhostChain;
  readonly rpcUrl: string;
  readonly userKey: Hex;
  readonly token: Address;
  readonly indexerUrl: string;
  readonly verifierUrls: readonly [string, string, string];
};

export type E2eConfig = LocalConfig | TestnetConfig | MainnetConfig;

export class E2eSettingMissingError extends TaggedError("E2eSettingMissingError")<{
  variable: string;
  message: string;
}> {}

export class E2eSettingInvalidError extends TaggedError("E2eSettingInvalidError")<{
  variable: string;
  expected: string;
  message: string;
}> {}

export class MainnetNotEnabledError extends TaggedError("MainnetNotEnabledError")<{
  message: string;
}> {}

export class MainnetInCiError extends TaggedError("MainnetInCiError")<{
  message: string;
}> {}

export class MainnetNotDeployedError extends TaggedError("MainnetNotDeployedError")<{
  chainId: number;
  message: string;
}> {}

export type E2eConfigError =
  | E2eSettingMissingError
  | E2eSettingInvalidError
  | MainnetNotEnabledError
  | MainnetInCiError
  | MainnetNotDeployedError;

export type E2eConfigOptions = {
  readonly mainnet?: GhostChain;
};

const missing = (variable: string): E2eSettingMissingError =>
  new E2eSettingMissingError({
    variable,
    message: `Set ${variable}. See packages/e2e/README.md.`,
  });

const invalid = (variable: string, expected: string): E2eSettingInvalidError =>
  new E2eSettingInvalidError({
    variable,
    expected,
    message: `${variable} must be ${expected}.`,
  });

const valueOf = (env: Env, variable: string): string | undefined => {
  const value = env[variable];
  return value === undefined || value === "" ? undefined : value;
};

const required = (env: Env, variable: string): Result<string, E2eSettingMissingError> => {
  const value = valueOf(env, variable);
  return value === undefined ? Result.err(missing(variable)) : Result.ok(value);
};

const integerIn = (
  text: string,
  variable: string,
  min: number,
  max: number,
): Result<number, E2eSettingInvalidError> => {
  const value = Number(text);
  return /^\d+$/u.test(text) && value >= min && value <= max
    ? Result.ok(value)
    : Result.err(invalid(variable, `a whole number from ${min} to ${max}`));
};

const readPort = (
  env: Env,
  variable: string,
  count: number,
): Result<number, E2eSettingMissingError | E2eSettingInvalidError> =>
  required(env, variable).andThen((text) => integerIn(text, variable, 1, 65_536 - count));

const readRefundDelay = (env: Env, fallback: number): Result<number, E2eSettingInvalidError> => {
  const text = valueOf(env, E2E_ENV.refundDelay);
  return text === undefined
    ? Result.ok(fallback)
    : integerIn(text, E2E_ENV.refundDelay, 1, MAX_REFUND_DELAY);
};

const isKey = (text: string): text is Hex => /^0x[0-9a-fA-F]{64}$/u.test(text);

const readKey = (
  env: Env,
  variable: string,
): Result<Hex, E2eSettingMissingError | E2eSettingInvalidError> =>
  required(env, variable).andThen((text) =>
    isKey(text) ? Result.ok(text) : Result.err(invalid(variable, "0x and then 64 hex digits")),
  );

const isAddress = (text: string): text is Address => /^0x[0-9a-fA-F]{40}$/u.test(text);

const readAddress = (
  env: Env,
  variable: string,
): Result<Address, E2eSettingMissingError | E2eSettingInvalidError> =>
  required(env, variable).andThen((text) =>
    isAddress(text) ? Result.ok(text) : Result.err(invalid(variable, "0x and then 40 hex digits")),
  );

const isUrl = (text: string, protocols: ReadonlyArray<string>): boolean =>
  URL.canParse(text) && protocols.includes(new URL(text).protocol);

const readUrl = (
  env: Env,
  variable: string,
  fallback: string,
  protocols: ReadonlyArray<string>,
): Result<string, E2eSettingInvalidError> => {
  const text = valueOf(env, variable) ?? fallback;
  return isUrl(text, protocols)
    ? Result.ok(text)
    : Result.err(invalid(variable, `a ${protocols.join(" or ")} URL`));
};

const readLocal = (env: Env): Result<LocalConfig, E2eConfigError> =>
  Result.gen(function* () {
    const anvilPort = yield* readPort(env, E2E_ENV.anvilPort, 1);
    const servicePort = yield* readPort(env, E2E_ENV.servicePort, SERVICE_PORT_COUNT);
    const refundDelay = yield* readRefundDelay(env, LOCAL_REFUND_DELAY);
    return Result.ok({ network: "local", anvilPort, servicePort, refundDelay } as const);
  });

const readTestnet = (env: Env): Result<TestnetConfig, E2eConfigError> =>
  Result.gen(function* () {
    const rpcUrl = yield* readUrl(env, E2E_ENV.testnetRpc, TESTNET_RPC, ["https:", "http:"]);
    const servicePort = yield* readPort(env, E2E_ENV.servicePort, SERVICE_PORT_COUNT);
    const refundDelay = yield* readRefundDelay(env, TESTNET_REFUND_DELAY);
    const deployerKey = yield* readKey(env, E2E_ENV.deployerKey);
    const relayerKey = yield* readKey(env, E2E_ENV.relayerKey);
    const [first, second, third] = E2E_ENV.verifierSeeds;
    const verifierSeeds = [
      yield* readKey(env, first),
      yield* readKey(env, second),
      yield* readKey(env, third),
    ] as const;
    const screenerSeed = yield* readKey(env, E2E_ENV.screenerSeed);
    return Result.ok({
      network: "testnet",
      rpcUrl,
      servicePort,
      refundDelay,
      deployerKey,
      relayerKey,
      verifierSeeds,
      screenerSeed,
    } as const);
  });

const readVerifierUrls = (
  env: Env,
): Result<readonly [string, string, string], E2eSettingMissingError | E2eSettingInvalidError> =>
  required(env, E2E_ENV.mainnetVerifiers).andThen((text) => {
    const [first, second, third, ...rest] = text.split(",").map((url) => url.trim());
    return first !== undefined &&
      second !== undefined &&
      third !== undefined &&
      rest.length === 0 &&
      [first, second, third].every((url) => isUrl(url, ["https:"]))
      ? Result.ok([first, second, third] as const)
      : Result.err(invalid(E2E_ENV.mainnetVerifiers, "3 HTTPS URLs split by commas"));
  });

const requireMainnetPool = (chain: GhostChain): Result<GhostChain, MainnetNotDeployedError> =>
  chain.contracts["ghostPool"] === undefined
    ? Result.err(
        new MainnetNotDeployedError({
          chainId: chain.id,
          message: `The SDK has no GhostPool on chain ${chain.id}. Deploy the contracts on mainnet and add them to the SDK chain first.`,
        }),
      )
    : Result.ok(chain);

const requireEnabled = (env: Env): Result<Hex, E2eConfigError> => {
  if (valueOf(env, "CI") !== undefined) {
    return Result.err(
      new MainnetInCiError({
        message: "The mainnet run is only for a maintainer machine, never for CI.",
      }),
    );
  }
  return valueOf(env, E2E_ENV.mainnetKey) === undefined
    ? Result.err(
        new MainnetNotEnabledError({
          message: `The mainnet run spends real funds. Set ${E2E_ENV.mainnetKey} to the key of a test account with small funds to enable it.`,
        }),
      )
    : readKey(env, E2E_ENV.mainnetKey);
};

const readMainnet = (env: Env, mainnet: GhostChain): Result<MainnetConfig, E2eConfigError> =>
  Result.gen(function* () {
    const userKey = yield* requireEnabled(env);
    const chain = yield* requireMainnetPool(mainnet);
    const rpcUrl = yield* readUrl(env, E2E_ENV.mainnetRpc, MAINNET_RPC, ["https:"]);
    const token = yield* readAddress(env, E2E_ENV.mainnetToken);
    const indexerText = yield* required(env, E2E_ENV.mainnetIndexer);
    const indexerUrl = yield* readUrl(env, E2E_ENV.mainnetIndexer, indexerText, ["https:"]);
    const verifierUrls = yield* readVerifierUrls(env);
    return Result.ok({
      network: "mainnet",
      chain,
      rpcUrl,
      userKey,
      token,
      indexerUrl,
      verifierUrls,
    } as const);
  });

export const readE2eConfig = (
  env: Env,
  options: E2eConfigOptions = {},
): Result<E2eConfig, E2eConfigError> =>
  required(env, E2E_ENV.network).andThen((network): Result<E2eConfig, E2eConfigError> => {
    switch (network) {
      case "local":
        return readLocal(env);
      case "testnet":
        return readTestnet(env);
      case "mainnet":
        return readMainnet(env, options.mainnet ?? xLayer);
      default:
        return Result.err(invalid(E2E_ENV.network, "local, testnet or mainnet"));
    }
  });
