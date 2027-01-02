import { Result } from "better-result";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { DEFAULT_BAG_SEED_KEY, isGhostBagsError, loadBagSeed, saveBagSeed } from "../src/index.ts";
import type { BagSeedStorage, GhostBagsError } from "../src/index.ts";

const SEED = Uint8Array.from({ length: 32 }, (_, at) => 0xc0 + at);
const SEED_HEX = Array.from(SEED, (byte) => byte.toString(16).padStart(2, "0")).join("");
const PASSWORD = "a long and private password";

type MemoryStorage = BagSeedStorage & { readonly items: Map<string, string> };

const asyncStorage = (): MemoryStorage => {
  const items = new Map<string, string>();
  return {
    items,
    getItem: async (key) => items.get(key),
    setItem: async (key, value) => {
      items.set(key, value);
    },
  };
};

const webStorageLike = (): MemoryStorage => {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
};

const rejected = async <Value>(run: () => Promise<Value>): Promise<GhostBagsError> => {
  const result = await Result.tryPromise(run);
  return result.isErr() && isGhostBagsError(result.error.cause)
    ? result.error.cause
    : expect.fail("The promise did not reject with a Ghost Bags error.");
};

describe("saveBagSeed and loadBagSeed", () => {
  const saved = asyncStorage();

  beforeAll(async () => {
    await saveBagSeed({ storage: saved, seed: SEED, password: PASSWORD });
  });

  it("give back the bag seed with the same password", async () => {
    expect(await loadBagSeed({ storage: saved, password: PASSWORD })).toEqual(SEED);
  });

  it("store only encrypted text at the default key", () => {
    const text = saved.items.get(DEFAULT_BAG_SEED_KEY) ?? "";

    expect([...saved.items.keys()]).toEqual(["ghostbags.bag-seed"]);
    expect(JSON.parse(text)).toMatchObject({
      format: "ghostbags-encrypted-bag-seed",
      kdf: { name: "argon2id", memoryKiB: 65_536, iterations: 3, parallelism: 4 },
      cipher: { name: "xchacha20-poly1305" },
    });
    expect(text).not.toContain(SEED_HEX);
    expect(text).not.toContain(PASSWORD);
  });

  it("reject another password with a WrongPasswordError", async () => {
    const error = await rejected(() => loadBagSeed({ storage: saved, password: "guess" }));

    expect(error).toMatchObject({ _tag: "WrongPasswordError" });
    expect(isGhostBagsError(error)).toBe(true);
    expect(JSON.stringify(error)).not.toContain(PASSWORD);
  });

  it("reject a second save at the same key with a BagSeedExistsError", async () => {
    const error = await rejected(() =>
      saveBagSeed({ storage: saved, seed: new Uint8Array(32), password: PASSWORD }),
    );

    expect(error).toMatchObject({ _tag: "BagSeedExistsError", key: DEFAULT_BAG_SEED_KEY });
    expect(await loadBagSeed({ storage: saved, password: PASSWORD })).toEqual(SEED);
  });

  it("work with a synchronous storage in the shape of localStorage, at another key", async () => {
    const storage = webStorageLike();
    await saveBagSeed({ storage, seed: SEED, password: PASSWORD, key: "bag-2" });

    expect([...storage.items.keys()]).toEqual(["bag-2"]);
    expect(await loadBagSeed({ storage, password: PASSWORD, key: "bag-2" })).toEqual(SEED);
  });

  it("replace a stored seed when overwrite is true", async () => {
    const storage = webStorageLike();
    const other = new Uint8Array(32).fill(1);
    await saveBagSeed({ storage, seed: other, password: "first password" });
    await saveBagSeed({ storage, seed: SEED, password: PASSWORD, overwrite: true });

    expect(await loadBagSeed({ storage, password: PASSWORD })).toEqual(SEED);
  });

  it("reject a missing seed with a BagSeedNotFoundError", async () => {
    const error = await rejected(() =>
      loadBagSeed({ storage: webStorageLike(), password: PASSWORD }),
    );

    expect(error).toMatchObject({ _tag: "BagSeedNotFoundError", key: DEFAULT_BAG_SEED_KEY });
  });

  it("reject changed stored text with an InvalidEncryptedBagSeedError", async () => {
    const storage = webStorageLike();
    storage.items.set(DEFAULT_BAG_SEED_KEY, '{"format":"ghostbags-encrypted-bag-seed"}');

    expect(await rejected(() => loadBagSeed({ storage, password: PASSWORD }))).toMatchObject({
      _tag: "InvalidEncryptedBagSeedError",
      field: "version",
    });
  });

  it("reject a storage failure with a BagSeedStorageError", async () => {
    const failing: BagSeedStorage = {
      getItem: () => Promise.reject(new Error("disk is full")),
      setItem: () => undefined,
    };

    expect(
      await rejected(() => loadBagSeed({ storage: failing, password: PASSWORD })),
    ).toMatchObject({ _tag: "BagSeedStorageError", operation: "read" });
  });

  it("reject an empty password with an InvalidPasswordError", async () => {
    expect(
      await rejected(() => saveBagSeed({ storage: webStorageLike(), seed: SEED, password: "" })),
    ).toMatchObject({ _tag: "InvalidPasswordError" });
  });
});
