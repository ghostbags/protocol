import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { inspect } from "node:util";
import { accountAddress, initSync } from "@orbinum/crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  bagSeedToMnemonic,
  checkKeyBundle,
  deriveAppKey,
  isSpendingKeyOf,
  mnemonicToBagSeed,
  openBag,
  toOrbinumAddress,
} from "../src/index.ts";

const SEED_A = new Uint8Array(32).fill(0x03);
const SEED_B = Uint8Array.from({ length: 32 }, (_, at) => at);
const SEED_A_HEX = "03".repeat(32);
const SEED_A_GHOST_ADDRESS = "gb1q9jwv3jrk50udesg2sdjs8tjrvga2nknljw7typtlsvhp8l6n78p52v5hkq";
const SEED_A_ADDRESS_DATA = /^orbpq1q9jwv3jrk50udesg2sdjs8tjrvga2nknljw7typtlsvhp8l6n78p5.{6}$/;

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

describe("openBag", () => {
  it("gives the same keys for the same seed", () => {
    const first = openBag(SEED_A).unwrap();
    const second = openBag(Uint8Array.from(SEED_A)).unwrap();

    expect(second).toEqual(first);
    expect(second.seed).toEqual(first.seed);
    expect(second.spendingKey).toBe(first.spendingKey);
    expect(second.selfChannel).toBe(first.selfChannel);
  });

  it("gives other keys for another seed", () => {
    const a = openBag(SEED_A).unwrap();
    const b = openBag(SEED_B).unwrap();

    expect(b.owner).not.toBe(a.owner);
    expect(b.spendingKey).not.toBe(a.spendingKey);
    expect(b.selfChannel).not.toBe(a.selfChannel);
    expect(b.keyBundle).not.toBe(a.keyBundle);
    expect(b.ghostAddress).not.toBe(a.ghostAddress);
  });

  it("opens account 0 of the library wallet, with its owner and 1265-byte key bundle", () => {
    const bag = openBag(SEED_A).unwrap();
    const library: unknown = JSON.parse(accountAddress(SEED_A, 0));

    expect(bag.account).toBe(0);
    expect(library).toMatchObject({
      address: expect.stringMatching(SEED_A_ADDRESS_DATA),
      owner: bag.owner,
    });
    expect(library).toMatchObject({ bundle: bag.keyBundle.slice(2) });
    expect(bag.keyBundle).toHaveLength(2 + 2 * 1265);
    expect(bag.owner).toMatch(/^[0-9a-f]{96}$/);
    expect(bag.spendingKey).toMatch(/^[0-9a-f]{96}$/);
    expect(bag.selfChannel).toMatch(/^[0-9a-f]{64}$/);
  });

  it("has the gb1 ghost address of its key bundle", () => {
    const bag = openBag(SEED_A).unwrap();
    const library: unknown = JSON.parse(accountAddress(SEED_A, 0));

    expect(bag.ghostAddress).toBe(SEED_A_GHOST_ADDRESS);
    expect(library).toMatchObject({ address: toOrbinumAddress(bag.ghostAddress).unwrap() });
    expect(
      checkKeyBundle({ ghostAddress: bag.ghostAddress, keyBundle: bag.keyBundle }).isOk(),
    ).toBe(true);
  });

  it("shows the ghost address in logs, since it is public", () => {
    const bag = openBag(SEED_B).unwrap();

    expect(JSON.stringify(bag)).toContain(bag.ghostAddress);
    expect(inspect(bag)).toContain(bag.ghostAddress);
  });

  it("gives the same bag and App keys after a restore from the 24 words", () => {
    const restored = mnemonicToBagSeed(bagSeedToMnemonic(SEED_B).unwrap()).unwrap();

    expect(openBag(restored).unwrap()).toEqual(openBag(SEED_B).unwrap());
    expect(openBag(restored).unwrap().spendingKey).toBe(openBag(SEED_B).unwrap().spendingKey);
    expect(deriveAppKey(restored, 0).unwrap().publicKey).toEqual(
      deriveAppKey(SEED_B, 0).unwrap().publicKey,
    );
  });

  it("is readonly data with no methods", () => {
    const bag = openBag(SEED_A).unwrap();

    expect(Object.isFrozen(bag)).toBe(true);
    expect(Object.values(bag).some((value) => typeof value === "function")).toBe(false);
  });

  it("keeps the seed, the spending key and the self channel out of logs and JSON", () => {
    const bag = openBag(SEED_A).unwrap();
    const printed = `${inspect(bag, { depth: 5 })} ${JSON.stringify(bag)} ${String(bag)}`;

    expect(printed).toContain(bag.owner);
    expect(printed).not.toContain(bag.spendingKey);
    expect(printed).not.toContain(bag.selfChannel);
    expect(printed).not.toContain(SEED_A_HEX);
    expect(printed).not.toMatch(/\b3, 3, 3\b/);
  });

  it("refuses a seed that does not have 32 bytes", () => {
    const result = openBag(new Uint8Array(33));

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidBagSeedError",
      length: 33,
    });
  });
});

describe("isSpendingKeyOf", () => {
  it("is true only for the spending key of the owner", () => {
    const bag = openBag(SEED_A).unwrap();
    const other = openBag(SEED_B).unwrap();

    expect(isSpendingKeyOf(bag.spendingKey, bag.owner).unwrap()).toBe(true);
    expect(isSpendingKeyOf(other.spendingKey, bag.owner).unwrap()).toBe(false);
    expect(isSpendingKeyOf(bag.owner, bag.owner).unwrap()).toBe(false);
    expect(isSpendingKeyOf(undefined, bag.owner).unwrap()).toBe(false);
    expect(isSpendingKeyOf("00", bag.owner).unwrap()).toBe(false);
  });
});
