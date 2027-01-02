import { describe, expect, it } from "vite-plus/test";
import {
  DEFAULT_SEED_STORE_KDF,
  decryptBagSeed,
  encryptBagSeed,
  formatEncryptedBagSeed,
  parseEncryptedBagSeed,
} from "../src/index.ts";
import type { EncryptedBagSeed } from "../src/index.ts";

const SEED = Uint8Array.from({ length: 32 }, (_, at) => 0xa0 + at);
const SEED_HEX = Array.from(SEED, (byte) => byte.toString(16).padStart(2, "0")).join("");
const PASSWORD = "correct horse battery staple";
const FAST_KDF = { memoryKiB: 64, iterations: 1, parallelism: 1 } as const;

const counterBytes = (length: number): Uint8Array =>
  Uint8Array.from({ length }, (_, at) => (at * 7 + length) % 256);

const encrypt = async (password = PASSWORD): Promise<EncryptedBagSeed> =>
  (
    await encryptBagSeed({ seed: SEED, password, randomBytes: counterBytes, kdf: FAST_KDF })
  ).unwrap();

const flipLastByte = (hex: `0x${string}`): `0x${string}` =>
  `0x${hex.slice(2, -2)}${hex.slice(-2) === "00" ? "01" : "00"}`;

const decryptError = async (encrypted: EncryptedBagSeed, password = PASSWORD) => {
  const result = await decryptBagSeed({ encrypted, password });
  return result.isErr() ? result.error : expect.fail("The seed was decrypted.");
};

describe("encryptBagSeed and decryptBagSeed", () => {
  it("give back the same bag seed with the same password", async () => {
    const encrypted = await encrypt();

    expect((await decryptBagSeed({ encrypted, password: PASSWORD })).unwrap()).toEqual(SEED);
  });

  it("refuse another password", async () => {
    expect(await decryptError(await encrypt(), "correct horse battery stapler")).toMatchObject({
      _tag: "WrongPasswordError",
    });
  });

  it("refuse a changed ciphertext", async () => {
    const encrypted = await encrypt();
    const changed = { ...encrypted, ciphertext: flipLastByte(encrypted.ciphertext) };

    expect(await decryptError(changed)).toMatchObject({ _tag: "WrongPasswordError" });
  });

  it("refuse changed Argon2id parameters", async () => {
    const encrypted = await encrypt();
    const changed = { ...encrypted, kdf: { ...encrypted.kdf, iterations: 2 } };

    expect(await decryptError(changed)).toMatchObject({ _tag: "WrongPasswordError" });
  });

  it.each([
    ["iterations", { iterations: 0 }],
    ["parallelism", { parallelism: 17 }],
    ["memoryKiB", { memoryKiB: 4 }],
  ])("refuse a stored bag seed with a bad Argon2id %s", async (field, cost) => {
    const encrypted = await encrypt();
    const changed = { ...encrypted, kdf: { ...encrypted.kdf, ...cost } };

    expect(await decryptError(changed)).toMatchObject({
      _tag: "InvalidEncryptedBagSeedError",
      field: `kdf.${field}`,
    });
  });

  it("read the same password in composed and decomposed Unicode form", async () => {
    const encrypted = await encrypt("caf\u00e9 au lait");

    expect((await decryptBagSeed({ encrypted, password: "cafe\u0301 au lait" })).unwrap()).toEqual(
      SEED,
    );
  });

  it("take a 16-byte salt and a 24-byte nonce from the random source", async () => {
    const requests: Array<number> = [];
    const result = await encryptBagSeed({
      seed: SEED,
      password: PASSWORD,
      randomBytes: (length) => {
        requests.push(length);
        return counterBytes(length);
      },
      kdf: FAST_KDF,
    });

    expect(requests).toEqual([16, 24]);
    expect(result.unwrap()).toMatchObject({
      kdf: { salt: expect.stringMatching(/^0x[0-9a-f]{32}$/) },
      cipher: { name: "xchacha20-poly1305", nonce: expect.stringMatching(/^0x[0-9a-f]{48}$/) },
      ciphertext: expect.stringMatching(/^0x[0-9a-f]{96}$/),
    });
  });

  it("hold neither the seed nor the password in the stored text", async () => {
    const text = formatEncryptedBagSeed(await encrypt());

    expect(text).not.toContain(SEED_HEX);
    expect(text).not.toContain(PASSWORD);
  });

  it("use Argon2id with 64 MiB, 3 passes and 4 lanes by default", async () => {
    const result = await encryptBagSeed({
      seed: SEED,
      password: PASSWORD,
      randomBytes: counterBytes,
    });
    const encrypted = result.unwrap();

    expect(DEFAULT_SEED_STORE_KDF).toEqual({ memoryKiB: 65_536, iterations: 3, parallelism: 4 });
    expect(encrypted.kdf).toMatchObject({
      name: "argon2id",
      version: 19,
      memoryKiB: 65_536,
      iterations: 3,
      parallelism: 4,
    });
    expect((await decryptBagSeed({ encrypted, password: PASSWORD })).unwrap()).toEqual(SEED);
  });

  it("refuse an empty password", async () => {
    const result = await encryptBagSeed({
      seed: SEED,
      password: "",
      randomBytes: counterBytes,
      kdf: FAST_KDF,
    });

    expect(result.isErr() && result.error).toMatchObject({ _tag: "InvalidPasswordError" });
  });

  it("refuse a seed that does not have 32 bytes", async () => {
    const result = await encryptBagSeed({
      seed: new Uint8Array(31),
      password: PASSWORD,
      randomBytes: counterBytes,
      kdf: FAST_KDF,
    });

    expect(result.isErr() && result.error).toMatchObject({ _tag: "InvalidBagSeedError" });
  });

  it("refuse Argon2id costs out of range", async () => {
    const result = await encryptBagSeed({
      seed: SEED,
      password: PASSWORD,
      randomBytes: counterBytes,
      kdf: { ...FAST_KDF, parallelism: 0 },
    });

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidSeedStoreKdfError",
      field: "parallelism",
    });
  });
});

describe("formatEncryptedBagSeed and parseEncryptedBagSeed", () => {
  it("give back the same record", async () => {
    const encrypted = await encrypt();

    expect(parseEncryptedBagSeed(formatEncryptedBagSeed(encrypted)).unwrap()).toEqual(encrypted);
  });

  it.each([
    ["not JSON", "{", "$"],
    ["another format", JSON.stringify({ format: "other" }), "format"],
  ])("name the bad field of %s", (_name, text, field) => {
    const result = parseEncryptedBagSeed(text);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidEncryptedBagSeedError",
      field,
    });
  });

  it.each([
    ["kdf.memoryKiB", { kdf: { memoryKiB: 2 ** 30 } }],
    ["kdf.salt", { kdf: { salt: "0x00" } }],
    ["cipher.nonce", { cipher: { nonce: "0x00" } }],
    ["ciphertext", { ciphertext: "0x00" }],
  ])("name a bad %s", async (field, patch) => {
    const encrypted = await encrypt();
    const changed = {
      ...encrypted,
      ...patch,
      kdf: { ...encrypted.kdf, ...("kdf" in patch ? patch.kdf : null) },
      cipher: { ...encrypted.cipher, ...("cipher" in patch ? patch.cipher : null) },
    };
    const result = parseEncryptedBagSeed(JSON.stringify(changed));

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidEncryptedBagSeedError",
      field,
    });
  });
});
