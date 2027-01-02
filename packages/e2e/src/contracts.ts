import { readFile } from "node:fs/promises";
import { Result } from "better-result";
import type { Address, Hex } from "viem";
import { concatHex, encodeAbiParameters, isHex, keccak256 } from "viem";
import { chainWallet, sendAndWait } from "./chain.ts";
import type { E2eStepError } from "./errors.ts";
import { stepFailed } from "./errors.ts";

const CONTRACTS = new URL("../../../contracts/", import.meta.url);

export const ML_DSA_65_PRECOMPILE: Address = "0x786c617965720000000000000000000000000100";

export type Artifact = {
  readonly bytecode: Hex;
  readonly deployedBytecode: Hex;
};

const hexObject = (value: unknown): Hex | undefined =>
  typeof value === "object" &&
  value !== null &&
  "object" in value &&
  typeof value.object === "string" &&
  isHex(value.object)
    ? value.object
    : undefined;

const toArtifact = (value: unknown): Artifact | undefined => {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const bytecode = "bytecode" in value ? hexObject(value.bytecode) : undefined;
  const deployedBytecode =
    "deployedBytecode" in value ? hexObject(value.deployedBytecode) : undefined;
  return bytecode === undefined || deployedBytecode === undefined
    ? undefined
    : { bytecode, deployedBytecode };
};

export const readArtifact = async (
  source: string,
  contract: string,
): Promise<Result<Artifact, E2eStepError>> => {
  const file = new URL(`out/${source}/${contract}.json`, CONTRACTS);
  const read = await Result.tryPromise(async () => {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    return toArtifact(parsed);
  });
  return read.isOk() && read.value !== undefined
    ? Result.ok(read.value)
    : Result.err(
        stepFailed(
          `Run forge build in contracts/ first: out/${source}/${contract}.json is missing.`,
        ),
      );
};

export type Deployment = {
  readonly address: Address;
  readonly blockNumber: bigint;
  readonly transactionHash: Hex;
};

const isAddress = (value: unknown): value is Address =>
  typeof value === "string" && /^0x[0-9a-fA-F]{40}$/u.test(value);

const toDeployment = (value: unknown): Deployment | undefined =>
  typeof value === "object" &&
  value !== null &&
  "address" in value &&
  isAddress(value.address) &&
  "blockNumber" in value &&
  typeof value.blockNumber === "number" &&
  "transactionHash" in value &&
  typeof value.transactionHash === "string" &&
  isHex(value.transactionHash)
    ? {
        address: value.address,
        blockNumber: BigInt(value.blockNumber),
        transactionHash: value.transactionHash,
      }
    : undefined;

export const readDeployment = async (
  chainId: number,
  contract: string,
): Promise<Result<Deployment, E2eStepError>> => {
  const file = new URL(`deployments/${chainId}/${contract}.json`, CONTRACTS);
  const read = await Result.tryPromise(async () => {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    return toDeployment(parsed);
  });
  return read.isOk() && read.value !== undefined
    ? Result.ok(read.value)
    : Result.err(
        stepFailed(
          `contracts/deployments/${chainId}/${contract}.json is missing or has no address.`,
        ),
      );
};

export type ContractToDeploy = {
  readonly source: string;
  readonly contract: string;
  readonly args?: Hex;
};

export const deployContract = async (
  rpcUrl: string,
  deployerKey: Hex,
  { source, contract, args = "0x" }: ContractToDeploy,
): Promise<Result<Deployment, E2eStepError>> => {
  const artifact = await readArtifact(source, contract);
  if (artifact.isErr()) {
    return artifact;
  }
  const wallet = chainWallet(rpcUrl, deployerKey);
  const sent = await sendAndWait(rpcUrl, () =>
    wallet.sendTransaction({ chain: null, data: concatHex([artifact.value.bytecode, args]) }),
  );
  if (sent.isErr()) {
    return Result.err(stepFailed(`${contract} was not deployed. ${sent.error.message}`));
  }
  const { contractAddress, blockNumber, transactionHash } = sent.value;
  return contractAddress === null || contractAddress === undefined
    ? Result.err(stepFailed(`${contract} was not deployed in ${transactionHash}.`))
    : Result.ok({ address: contractAddress, blockNumber, transactionHash });
};

export const SHIELD_LIMITS = {
  minShield: 100_000n,
  maxShield: 100_000_000n,
  poolCap: 5_000_000_000n,
  protocolFeeBps: 10,
} as const;

export type ScreeningArgs = {
  readonly screenerPublicKey: Hex;
  readonly refundDelay: number;
  readonly protocolFeeRecipient: Address;
};

const SCREENING_TUPLE = {
  type: "tuple",
  components: [
    { name: "screenerKeyHash", type: "bytes32" },
    { name: "refundDelay", type: "uint32" },
    { name: "protocolFeeRecipient", type: "address" },
  ],
} as const;

const screeningTuple = (screening: ScreeningArgs) => ({
  screenerKeyHash: keccak256(screening.screenerPublicKey),
  refundDelay: screening.refundDelay,
  protocolFeeRecipient: screening.protocolFeeRecipient,
});

export const fixedPoolSettingsArgs = (token: Address, screening: ScreeningArgs): Hex =>
  encodeAbiParameters(
    [
      { type: "address[]" },
      { type: "uint64" },
      { type: "uint64" },
      { type: "uint64" },
      { type: "uint16" },
      { type: "bool" },
      SCREENING_TUPLE,
    ],
    [
      [token],
      SHIELD_LIMITS.minShield,
      SHIELD_LIMITS.maxShield,
      SHIELD_LIMITS.poolCap,
      SHIELD_LIMITS.protocolFeeBps,
      false,
      screeningTuple(screening),
    ],
  );

export type GhostAdminArgs = ScreeningArgs & {
  readonly token: Address;
  readonly adminPublicKey: Hex;
  readonly committeePublicKeys: readonly [Hex, Hex, Hex];
};

export const ghostAdminArgs = (admin: GhostAdminArgs): Hex =>
  encodeAbiParameters(
    [
      { type: "bytes32" },
      {
        type: "tuple",
        components: [
          { name: "tokens", type: "address[]" },
          { name: "minShield", type: "uint64" },
          { name: "maxShield", type: "uint64" },
          { name: "poolCap", type: "uint64" },
          { name: "protocolFeeBps", type: "uint16" },
          { name: "committeeKeyHashes", type: "bytes32[3]" },
          { name: "screenerKeyHash", type: "bytes32" },
          { name: "refundDelay", type: "uint32" },
          { name: "protocolFeeRecipient", type: "address" },
        ],
      },
    ],
    [
      keccak256(admin.adminPublicKey),
      {
        tokens: [admin.token],
        ...SHIELD_LIMITS,
        committeeKeyHashes: [
          keccak256(admin.committeePublicKeys[0]),
          keccak256(admin.committeePublicKeys[1]),
          keccak256(admin.committeePublicKeys[2]),
        ],
        ...screeningTuple(admin),
      },
    ],
  );

export const addressArgs = (addresses: ReadonlyArray<Address>): Hex =>
  encodeAbiParameters(
    addresses.map(() => ({ type: "address" })),
    addresses,
  );
