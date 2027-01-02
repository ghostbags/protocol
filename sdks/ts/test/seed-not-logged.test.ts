import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { inspect } from "node:util";
import { Result } from "better-result";
import type { UnhandledException } from "better-result";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import {
  bagSeedToMnemonic,
  createBagSeed,
  loadBagSeed,
  loadCrypto,
  mnemonicToBagSeed,
  openBag,
  saveBagSeed,
} from "../src/index.ts";

const PASSWORD = "the password of this test";
const CONSOLE_METHODS = ["debug", "error", "info", "log", "trace", "warn"] as const;

const hexOf = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const printed = (value: unknown): string =>
  `${inspect(value, { depth: 8, showHidden: false })} ${JSON.stringify(value) ?? ""} ${String(value)}`;

const errorText = (result: Result<unknown, UnhandledException>): string =>
  result.isErr() ? `${printed(result.error)} ${printed(result.error.cause)}` : "";

beforeAll(async () => {
  const require = createRequire(import.meta.url);
  await loadCrypto({
    wasm: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the bag seed", () => {
  it("never reaches the console, a Bag print or an error", async () => {
    const spies = CONSOLE_METHODS.map((method) => vi.spyOn(console, method));
    const storage = new Map<string, string>();
    const adapter = {
      getItem: (key: string) => storage.get(key),
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
    };

    const seed = createBagSeed();
    const words = bagSeedToMnemonic(seed);
    const bag = openBag(mnemonicToBagSeed(words));
    await saveBagSeed({ storage: adapter, seed, password: PASSWORD });
    await loadBagSeed({ storage: adapter, password: PASSWORD });
    const failures = [
      errorText(
        Result.try(() => mnemonicToBagSeed(words.split(" ").with(0, "ghostbags").join(" "))),
      ),
      errorText(await Result.tryPromise(() => loadBagSeed({ storage: adapter, password: "x" }))),
      errorText(
        await Result.tryPromise(() => saveBagSeed({ storage: adapter, seed, password: PASSWORD })),
      ),
    ].join(" ");
    const secrets = [hexOf(seed), words, words.split(" ").slice(0, 3).join(" "), PASSWORD];
    const visible = `${printed(bag)} ${[...storage.values()].join(" ")} ${failures}`;

    spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
    expect(failures).toMatch(/InvalidMnemonicError/);
    expect(failures).toMatch(/WrongPasswordError/);
    expect(failures).toMatch(/BagSeedExistsError/);
    secrets.forEach((secret) => expect(visible).not.toContain(secret));
  });
});
