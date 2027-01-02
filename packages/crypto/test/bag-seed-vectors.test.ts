import { argon2Sync } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { accountAddress, initSync, owner, selfChannel, spendingKey } from "@orbinum/crypto";
import { hexToBytes } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  BAG_SEED_CASES,
  bagSeedVectorFile,
  decryptBagSeed,
  formatVectorFile,
  parseAppKeyVectors,
  parseBagSeedVectors,
} from "../src/index.ts";
import type { BagSeedVector } from "../src/index.ts";

const VECTORS_DIR = new URL("../../../vectors/", import.meta.url);
const VECTOR_FILE = new URL("bag-seeds.json", VECTORS_DIR);
const BIP39_7F =
  "legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth title";

const readVectors = (): ReadonlyArray<BagSeedVector> => {
  const result = parseBagSeedVectors(readFileSync(VECTOR_FILE, "utf8"));
  return result.isErr() ? expect.fail(result.error.message) : result.value;
};

const named = (vectors: ReadonlyArray<BagSeedVector>) =>
  vectors.map((vector) => [vector.name, vector] as const);

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

describe("bag seed vectors", () => {
  const vectors = readVectors();

  it("is the output of the vector generator", async () => {
    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(
      formatVectorFile(await bagSeedVectorFile(BAG_SEED_CASES)),
    );
  });

  it("has the BIP-39 reference words for bag seed 0x7f and the app-keys bag seed", () => {
    const appKeys = parseAppKeyVectors(readFileSync(new URL("app-keys.json", VECTORS_DIR), "utf8"));

    expect(vectors[0]?.mnemonic).toBe(BIP39_7F);
    expect(vectors.map((vector) => vector.seed)).toContain(appKeys.unwrap()[0]?.bagSeed);
  });

  it.each(named(vectors))("%s has 24 words", (_name, vector) => {
    expect(vector.mnemonic.split(" ")).toHaveLength(24);
  });

  it.each(named(vectors))("%s has the keys of account 0 from @orbinum/crypto", (_name, vector) => {
    const seed = hexToBytes(vector.seed);
    const sk = spendingKey(seed, 0);

    expect(vector.spendingKey).toBe(sk);
    expect(vector.owner).toBe(owner(sk));
    expect(vector.selfChannel).toBe(selfChannel(seed, 0));
    expect(JSON.parse(accountAddress(seed, 0))).toMatchObject({
      bundle: vector.keyBundle.slice(2),
    });
  });

  it.each(named(vectors))("%s decrypts with Node.js Argon2id", (_name, vector) => {
    const { kdf, cipher, ciphertext } = vector.encrypted;
    const key = argon2Sync("argon2id", {
      message: hexToBytes(vector.passwordBytes),
      nonce: hexToBytes(kdf.salt),
      memory: kdf.memoryKiB,
      passes: kdf.iterations,
      parallelism: kdf.parallelism,
      tagLength: 32,
    });
    const aad = new TextEncoder().encode("ghostbags-encrypted-bag-seed/1");
    const seed = xchacha20poly1305(new Uint8Array(key), hexToBytes(cipher.nonce), aad).decrypt(
      hexToBytes(ciphertext),
    );

    expect(vector.passwordBytes).toBe(
      `0x${Buffer.from(vector.password.normalize("NFKC")).toString("hex")}`,
    );
    expect(seed).toEqual(hexToBytes(vector.seed));
  });

  it.each(named(vectors))("%s decrypts with decryptBagSeed", async (_name, vector) => {
    const result = await decryptBagSeed({
      encrypted: vector.encrypted,
      password: vector.password,
    });

    expect(result.unwrap()).toEqual(hexToBytes(vector.seed));
  });
});

describe("parseBagSeedVectors", () => {
  it("names the vector that has a bad encrypted seed", () => {
    const file: unknown = JSON.parse(readFileSync(VECTOR_FILE, "utf8"));
    const json = JSON.stringify(file, (key, value: unknown) =>
      key === "ciphertext" ? "0x00" : value,
    );

    const result = parseBagSeedVectors(json);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "VectorFileShapeError",
      path: "vectors[0]",
    });
  });
});
