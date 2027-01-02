import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { keccak_256, sha3_256 } from "@noble/hashes/sha3.js";
import { accountAddress, initSync } from "@orbinum/crypto";
import { bech32m } from "@scure/base";
import { bytesToHex, hexToBytes } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  BUNDLE_COMMITMENT_CASES,
  bundleCommitmentVectorFile,
  checkKeyBundle,
  formatVectorFile,
  parseBagSeedVectors,
  parseBundleCommitmentVectors,
} from "../src/index.ts";
import type { BundleCommitmentVector } from "../src/index.ts";

const VECTORS_DIR = new URL("../../../vectors/", import.meta.url);
const VECTOR_FILE = new URL("bundle-commitments.json", VECTORS_DIR);
const LABEL = new TextEncoder().encode("orbinum/v1/address");

const readVectors = (): ReadonlyArray<BundleCommitmentVector> => {
  const result = parseBundleCommitmentVectors(readFileSync(VECTOR_FILE, "utf8"));
  return result.isErr() ? expect.fail(result.error.message) : result.value;
};

const named = (vectors: ReadonlyArray<BundleCommitmentVector>) =>
  vectors.map((vector) => [vector.name, vector] as const);

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

describe("bundle commitment vectors", () => {
  const vectors = readVectors();

  it("is the output of the vector generator", () => {
    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(
      formatVectorFile(bundleCommitmentVectorFile(BUNDLE_COMMITMENT_CASES)),
    );
  });

  it("has the bags of the bag-seeds vectors", () => {
    const bagSeeds = parseBagSeedVectors(
      readFileSync(new URL("bag-seeds.json", VECTORS_DIR), "utf8"),
    ).unwrap();

    bagSeeds.forEach((bag) =>
      expect(vectors).toContainEqual(
        expect.objectContaining({ bagSeed: bag.seed, keyBundle: bag.keyBundle, owner: bag.owner }),
      ),
    );
  });

  it.each(named(vectors))("%s has the account 0 address of @orbinum/crypto", (_name, vector) => {
    expect(JSON.parse(accountAddress(hexToBytes(vector.bagSeed), 0))).toEqual({
      owner: vector.owner,
      address: vector.orbinumAddress,
      bundle: vector.keyBundle.slice(2),
    });
  });

  it.each(named(vectors))("%s splits the 1265-byte bundle", (_name, vector) => {
    const bundle = hexToBytes(vector.keyBundle);

    expect(bundle).toHaveLength(1265);
    expect(bundle[0]).toBe(1);
    expect(bytesToHex(bundle.slice(1, 49)).slice(2)).toBe(vector.owner);
    expect(bytesToHex(bundle.slice(49))).toBe(vector.xWingPublicKey);
  });

  it.each(named(vectors))("%s has the SHA3-256 hash in both addresses", (_name, vector) => {
    const hash = sha3_256(Uint8Array.of(LABEL.length, ...LABEL, ...hexToBytes(vector.keyBundle)));
    const ghost = bech32m.decode(vector.ghostAddress);
    const library = bech32m.decode(vector.orbinumAddress);

    expect(bytesToHex(hash)).toBe(vector.addressHash);
    expect(ghost.prefix).toBe("gb");
    expect(library.prefix).toBe("orbpq");
    expect(ghost.words).toEqual(library.words);
    expect(bech32m.fromWords(ghost.words)).toEqual(Uint8Array.of(1, ...hash));
  });

  it.each(named(vectors))("%s has the keccak256 commitment of the bundle", (_name, vector) => {
    expect(bytesToHex(keccak_256(hexToBytes(vector.keyBundle)))).toBe(vector.commitment);
  });

  it.each(named(vectors))("%s passes checkKeyBundle", (_name, vector) => {
    expect(
      checkKeyBundle({ ghostAddress: vector.ghostAddress, keyBundle: vector.keyBundle }).isOk(),
    ).toBe(true);
  });
});

describe("parseBundleCommitmentVectors", () => {
  it("names the vector that has a bad commitment", () => {
    const file: unknown = JSON.parse(readFileSync(VECTOR_FILE, "utf8"));
    const json = JSON.stringify(file, (key, value: unknown) =>
      key === "commitment" ? "0x00" : value,
    );

    const result = parseBundleCommitmentVectors(json);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "VectorFileShapeError",
      path: "vectors[0]",
    });
  });
});
