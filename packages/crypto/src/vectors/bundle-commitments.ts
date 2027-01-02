import { panic, Result } from "better-result";
import { bytesToHex } from "viem";
import {
  keyBundleAddressHash,
  keyBundleCommitment,
  parseKeyBundle,
  toOrbinumAddress,
} from "../address/ghost-address.ts";
import { BAG_ACCOUNT, openBag } from "../bag/open-bag.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";

export const BUNDLE_COMMITMENTS_SUITE = "bundle-commitments";

export type BundleCommitmentVector = {
  readonly name: string;
  readonly bagSeed: Hex;
  readonly account: typeof BAG_ACCOUNT;
  readonly keyBundle: Hex;
  readonly owner: string;
  readonly xWingPublicKey: Hex;
  readonly addressHash: Hex;
  readonly ghostAddress: string;
  readonly orbinumAddress: string;
  readonly commitment: Hex;
};

export type BundleCommitmentCase = {
  readonly name: string;
  readonly bagSeed: Uint8Array;
};

const isSizedHex = (value: unknown, bytes: number): value is Hex =>
  isHex(value) && value.length === 2 + 2 * bytes;

const isAddress = (value: unknown, prefix: string): value is string =>
  typeof value === "string" && value.startsWith(`${prefix}1`);

export const isBundleCommitmentVector = (item: unknown): item is BundleCommitmentVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "bagSeed" in item &&
  isSizedHex(item.bagSeed, 32) &&
  "account" in item &&
  item.account === BAG_ACCOUNT &&
  "keyBundle" in item &&
  isSizedHex(item.keyBundle, 1265) &&
  "owner" in item &&
  typeof item.owner === "string" &&
  /^[0-9a-f]{96}$/.test(item.owner) &&
  "xWingPublicKey" in item &&
  isSizedHex(item.xWingPublicKey, 1216) &&
  "addressHash" in item &&
  isSizedHex(item.addressHash, 32) &&
  "ghostAddress" in item &&
  isAddress(item.ghostAddress, "gb") &&
  "orbinumAddress" in item &&
  isAddress(item.orbinumAddress, "orbpq") &&
  "commitment" in item &&
  isSizedHex(item.commitment, 32);

export const bundleCommitmentVector = (testCase: BundleCommitmentCase): BundleCommitmentVector =>
  Result.gen(function* () {
    const bag = yield* openBag(testCase.bagSeed);
    const bundle = yield* parseKeyBundle(bag.keyBundle);
    return Result.ok({
      name: testCase.name,
      bagSeed: bytesToHex(testCase.bagSeed),
      account: bag.account,
      keyBundle: bundle.bytes,
      owner: bundle.owner,
      xWingPublicKey: bundle.xWingPublicKey,
      addressHash: yield* keyBundleAddressHash(bundle.bytes),
      ghostAddress: bag.ghostAddress,
      orbinumAddress: yield* toOrbinumAddress(bag.ghostAddress),
      commitment: yield* keyBundleCommitment(bundle.bytes),
    } as const);
  }).match({
    ok: (vector) => vector,
    err: (error) => panic(`The "${testCase.name}" test vector case is invalid: ${error.message}`),
  });

export const BUNDLE_COMMITMENT_CASES: ReadonlyArray<BundleCommitmentCase> = [
  {
    name: "bag seed 0x03, the app-keys and bag-seeds bag",
    bagSeed: new Uint8Array(32).fill(0x03),
  },
  {
    name: "bag seed 0x7f, the bag-seeds BIP-39 reference bag",
    bagSeed: new Uint8Array(32).fill(0x7f),
  },
  {
    name: "bag seed 0x00 to 0x1f",
    bagSeed: Uint8Array.from({ length: 32 }, (_, at) => at),
  },
];

export const bundleCommitmentVectorFile = (
  cases: ReadonlyArray<BundleCommitmentCase>,
): VectorFile<BundleCommitmentVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: BUNDLE_COMMITMENTS_SUITE,
  description:
    'Key bundles of account 0 from @orbinum/crypto 0.3.1 (version 1 ‖ owner 48 ‖ X-Wing public key 1216 = 1265 bytes). `addressHash` is SHA3-256(0x12 ‖ "orbinum/v1/address" ‖ keyBundle). `ghostAddress` is bech32m("gb", 0x01 ‖ addressHash) and `orbinumAddress` is the same words with the prefix "orbpq". `commitment` is keccak256(keyBundle), the value that GhostDirectory stores.',
  vectors: cases.map(bundleCommitmentVector),
});

export const parseBundleCommitmentVectors = (
  json: string,
): Result<ReadonlyArray<BundleCommitmentVector>, VectorFileError> =>
  parseVectorFile(json, BUNDLE_COMMITMENTS_SUITE, isBundleCommitmentVector).map(
    (file) => file.vectors,
  );
