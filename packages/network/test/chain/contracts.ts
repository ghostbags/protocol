import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Result } from "better-result";
import type { Address, Hex } from "viem";
import {
  createPublicClient,
  createWalletClient,
  encodeAbiParameters,
  http,
  isHex,
  keccak256,
  parseAbi,
} from "viem";
import { foundry } from "viem/chains";

export const ML_DSA_65_PRECOMPILE = "0x786c617965720000000000000000000000000100";

export const COMMITTEE_VERIFIER_ABI = parseAbi([
  "constructor(address committeeKeys)",
  "function verify(bytes32 digest, bytes signatures) view",
  "error InvalidSignature(uint8 node)",
  "error NotEnoughSignatures(uint256 count, uint256 threshold)",
  "error NodesNotAscending(uint8 node)",
  "error WrongPublicKey(uint8 node)",
  "error UnknownNode(uint8 node)",
]);

const CONTRACTS_OUT = join(import.meta.dirname, "..", "..", "..", "..", "contracts", "out");

type Artifact = {
  readonly bytecode: { readonly object: Hex };
  readonly deployedBytecode: { readonly object: Hex };
};

const isHexObject = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  "object" in value &&
  typeof value.object === "string" &&
  isHex(value.object);

const isArtifact = (value: unknown): value is Artifact =>
  typeof value === "object" &&
  value !== null &&
  "bytecode" in value &&
  isHexObject(value.bytecode) &&
  "deployedBytecode" in value &&
  isHexObject(value.deployedBytecode);

const parseArtifact = (text: string): Artifact | undefined => {
  const value: unknown = JSON.parse(text);
  return isArtifact(value) ? value : undefined;
};

export const readArtifact = async (
  source: string,
  contract: string,
): Promise<Result<Artifact, string>> => {
  const file = join(CONTRACTS_OUT, source, `${contract}.json`);
  const read = await Result.tryPromise(async () => parseArtifact(await readFile(file, "utf8")));
  return read.isOk() && read.value !== undefined
    ? Result.ok(read.value)
    : Result.err(`Run forge build in contracts/ first: ${file} is missing or has no bytecode.`);
};

const COMMITTEE_KEYS_ABI = parseAbi(["constructor(bytes32[3] initial)"]);

export type CommitteeKeyHashes = readonly [Hex, Hex, Hex];

const deploy = async (
  rpcUrl: string,
  deployment: (account: Address) => Promise<Hex>,
): Promise<Result<Address, string>> => {
  const reader = createPublicClient({ chain: foundry, transport: http(rpcUrl) });
  const [account] = await createWalletClient({
    chain: foundry,
    transport: http(rpcUrl),
  }).getAddresses();
  if (account === undefined) {
    return Result.err("anvil has no unlocked account.");
  }
  const receipt = await reader.waitForTransactionReceipt({ hash: await deployment(account) });
  return receipt.contractAddress === null || receipt.contractAddress === undefined
    ? Result.err("The contract was not deployed.")
    : Result.ok(receipt.contractAddress);
};

export const deployCommitteeVerifier = async (
  rpcUrl: string,
  keyHashes: CommitteeKeyHashes,
): Promise<Result<Address, string>> => {
  const keysArtifact = await readArtifact("ChangeableCommitteeKeys.sol", "ChangeableCommitteeKeys");
  const verifierArtifact = await readArtifact("CommitteeVerifier.sol", "CommitteeVerifier");
  if (keysArtifact.isErr() || verifierArtifact.isErr()) {
    return Result.err(
      `${keysArtifact.isErr() ? keysArtifact.error : ""} ${verifierArtifact.isErr() ? verifierArtifact.error : ""}`,
    );
  }
  const wallet = createWalletClient({ chain: foundry, transport: http(rpcUrl) });
  const keys = await deploy(rpcUrl, (account) =>
    wallet.deployContract({
      account,
      abi: COMMITTEE_KEYS_ABI,
      bytecode: keysArtifact.value.bytecode.object,
      args: [[keyHashes[0], keyHashes[1], keyHashes[2]]],
    }),
  );
  return keys.isErr()
    ? keys
    : deploy(rpcUrl, (account) =>
        wallet.deployContract({
          account,
          abi: COMMITTEE_VERIFIER_ABI,
          bytecode: verifierArtifact.value.bytecode.object,
          args: [keys.value],
        }),
      );
};

export const stubAcceptSlot = (input: Uint8Array): Hex =>
  keccak256(
    encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [keccak256(input), 0n]),
  );

export type CommitteeSignatureEntry = {
  readonly node: number;
  readonly publicKey: Hex;
  readonly signature: Hex;
};

export const encodeCommitteeSignatures = (entries: ReadonlyArray<CommitteeSignatureEntry>): Hex =>
  encodeAbiParameters(
    [
      {
        type: "tuple[]",
        components: [
          { name: "node", type: "uint8" },
          { name: "publicKey", type: "bytes" },
          { name: "signature", type: "bytes" },
        ],
      },
    ],
    [entries],
  );
