import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Result } from "better-result";
import type { Hex } from "viem";
import { encodeAbiParameters, isHex, keccak256, parseAbi } from "viem";

export const ML_DSA_65_PRECOMPILE = "0x786c617965720000000000000000000000000100";

export const COMMITTEE_VERIFIER_ABI = parseAbi([
  "constructor(bytes32[3] committeeKeyHashes)",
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
