import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { accountAddress, initSync } from "@orbinum/crypto";
import { bech32m } from "@scure/base";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  checkKeyBundle,
  fromOrbinumAddress,
  ghostAddressOf,
  keyBundleCommitment,
  parseGhostAddress,
  parseKeyBundle,
  toOrbinumAddress,
} from "../src/index.ts";
import type { Hex } from "../src/index.ts";

const SEED_A = new Uint8Array(32).fill(0x03);
const SEED_B = Uint8Array.from({ length: 32 }, (_, at) => at);
const SEED_A_GHOST_ADDRESS = "gb1q9jwv3jrk50udesg2sdjs8tjrvga2nknljw7typtlsvhp8l6n78p52v5hkq";
const SEED_A_COMMITMENT = "0x3ed8887a7da8df3be832fe699101d112349ec18eba1dad3c8f785640d06d9623";
const BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

type LibraryAddress = { readonly owner: string; readonly address: string; readonly bundle: Hex };

const isLibraryAddress = (
  value: unknown,
): value is { readonly owner: string; readonly address: string; readonly bundle: string } =>
  typeof value === "object" &&
  value !== null &&
  "owner" in value &&
  typeof value.owner === "string" &&
  "address" in value &&
  typeof value.address === "string" &&
  "bundle" in value &&
  typeof value.bundle === "string";

const libraryAddress = (seed: Uint8Array): LibraryAddress => {
  const value: unknown = JSON.parse(accountAddress(seed, 0));
  return isLibraryAddress(value)
    ? { ...value, bundle: `0x${value.bundle}` }
    : expect.fail("accountAddress gave no address");
};

const withByte = (keyBundle: Hex, at: number, byte: number): Hex =>
  `0x${keyBundle.slice(2, 2 + 2 * at)}${byte.toString(16).padStart(2, "0")}${keyBundle.slice(4 + 2 * at)}`;

const characters = (text: string): ReadonlyArray<string> => text.split("");

const singleCharacterChanges = (address: string): ReadonlyArray<string> =>
  characters(address).flatMap((character, at) =>
    at === address.indexOf("1")
      ? []
      : characters(BECH32_CHARSET).flatMap((other) =>
          other === character ? [] : [`${address.slice(0, at)}${other}${address.slice(at + 1)}`],
        ),
  );

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

describe("ghostAddressOf", () => {
  it("gives the gb1 address that commits to the key bundle", () => {
    expect(ghostAddressOf(libraryAddress(SEED_A).bundle).unwrap()).toBe(SEED_A_GHOST_ADDRESS);
  });

  it("gives the library address words with the gb prefix for another bag", () => {
    const { address, bundle } = libraryAddress(SEED_B);
    const ghostAddress = ghostAddressOf(bundle).unwrap();

    expect(ghostAddress).toMatch(/^gb1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{59}$/);
    expect(bech32m.decode(ghostAddress).words).toEqual(bech32m.decode(address).words);
  });

  it("changes when one byte of the X-Wing public key changes", () => {
    const { bundle } = libraryAddress(SEED_A);

    expect(ghostAddressOf(withByte(bundle, 1264, 0x00)).unwrap()).not.toBe(SEED_A_GHOST_ADDRESS);
  });
});

describe("parseGhostAddress", () => {
  it("gives the lower-case form of a valid address", () => {
    expect(parseGhostAddress(SEED_A_GHOST_ADDRESS.toUpperCase()).unwrap()).toBe(
      SEED_A_GHOST_ADDRESS,
    );
  });

  it("fails the checksum for every change of one character", () => {
    const changed = singleCharacterChanges(SEED_A_GHOST_ADDRESS);

    expect(changed.length).toBeGreaterThan(1800);
    changed.forEach((address) => {
      const result = parseGhostAddress(address);
      expect(result.isErr() && result.error).toMatchObject({
        _tag: "InvalidGhostAddressError",
        reason: "checksum",
      });
    });
  });

  it.each([
    ["mixed case", `G${SEED_A_GHOST_ADDRESS.slice(1)}`],
    [
      "a character outside bech32",
      `${SEED_A_GHOST_ADDRESS.slice(0, 10)}b${SEED_A_GHOST_ADDRESS.slice(11)}`,
    ],
    ["no separator", SEED_A_GHOST_ADDRESS.replace("1", "")],
    ["an empty string", ""],
    ["more than 90 characters", `gb1${"q".repeat(88)}`],
  ])("refuses %s as format", (_name, address) => {
    const result = parseGhostAddress(address);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidGhostAddressError",
      prefix: "gb",
      reason: "format",
    });
  });

  it("refuses the library orbpq1 address", () => {
    const result = parseGhostAddress(libraryAddress(SEED_A).address);

    expect(result.isErr() && result.error).toMatchObject({ reason: "prefix" });
  });

  it("refuses a payload that is not 33 bytes", () => {
    const result = parseGhostAddress(bech32m.encode("gb", bech32m.toWords(new Uint8Array(32))));

    expect(result.isErr() && result.error).toMatchObject({ reason: "length" });
  });

  it("refuses an unknown version", () => {
    const payload = Uint8Array.of(2, ...new Uint8Array(32));
    const result = parseGhostAddress(bech32m.encode("gb", bech32m.toWords(payload)));

    expect(result.isErr() && result.error).toMatchObject({ reason: "version" });
  });
});

describe("toOrbinumAddress and fromOrbinumAddress", () => {
  it("turn a gb1 address into the library orbpq1 address and back", () => {
    const { address } = libraryAddress(SEED_A);

    expect(toOrbinumAddress(SEED_A_GHOST_ADDRESS).unwrap()).toBe(address);
    expect(fromOrbinumAddress(address).unwrap()).toBe(SEED_A_GHOST_ADDRESS);
  });

  it("refuse the address with the other prefix", () => {
    const toResult = toOrbinumAddress(libraryAddress(SEED_A).address);
    const fromResult = fromOrbinumAddress(SEED_A_GHOST_ADDRESS);

    expect(toResult.isErr() && toResult.error).toMatchObject({ prefix: "gb", reason: "prefix" });
    expect(fromResult.isErr() && fromResult.error).toMatchObject({
      prefix: "orbpq",
      reason: "prefix",
    });
  });
});

describe("parseKeyBundle", () => {
  it("splits the bundle into version, owner and X-Wing public key", () => {
    const { owner, bundle } = libraryAddress(SEED_A);
    const parsed = parseKeyBundle(bundle.toUpperCase().replace("0X", "0x")).unwrap();

    expect(parsed).toEqual({
      version: 1,
      owner,
      xWingPublicKey: `0x${bundle.slice(2 + 2 * 49)}`,
      bytes: bundle,
    });
    expect(parsed.xWingPublicKey).toHaveLength(2 + 2 * 1216);
  });

  it("accepts a library owner with a word above 2^31 - 2^27 + 1", () => {
    const { owner, bundle } = libraryAddress(new Uint8Array(32));

    expect(owner.slice(8, 16)).toBe("86ec197d");
    expect(parseKeyBundle(bundle).unwrap()).toMatchObject({ owner, bytes: bundle });
  });

  it("accepts an owner word of p - 1", () => {
    const bundle = `0x01${"0000007f"}${libraryAddress(SEED_A).bundle.slice(12)}` as const;

    expect(parseKeyBundle(bundle).isOk()).toBe(true);
  });

  it.each([
    ["no 0x prefix", (bundle: Hex) => bundle.slice(2), "hex"],
    ["an odd number of digits", (bundle: Hex) => `${bundle}0`, "hex"],
    ["a non-hex digit", (bundle: Hex) => `${bundle.slice(0, -1)}g`, "hex"],
    ["one byte too few", (bundle: Hex) => bundle.slice(0, -2), "length"],
    ["one byte too many", (bundle: Hex) => `${bundle}00`, "length"],
    ["version 2", (bundle: Hex) => withByte(bundle, 0, 2), "version"],
    ["an owner word of p", (bundle: Hex) => `0x01${"0100007f"}${bundle.slice(12)}`, "owner"],
  ] as const)("refuses %s", (_name, change, reason) => {
    const result = parseKeyBundle(change(libraryAddress(SEED_A).bundle));

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidKeyBundleError",
      reason,
    });
  });
});

describe("checkKeyBundle", () => {
  it("accepts the bundle of the address", () => {
    const { owner, bundle } = libraryAddress(SEED_A);

    expect(
      checkKeyBundle({ ghostAddress: SEED_A_GHOST_ADDRESS, keyBundle: bundle }).unwrap(),
    ).toMatchObject({ owner, bytes: bundle });
  });

  it("refuses the bundle of another bag", () => {
    const result = checkKeyBundle({
      ghostAddress: SEED_A_GHOST_ADDRESS.toUpperCase(),
      keyBundle: libraryAddress(SEED_B).bundle,
    });

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "KeyBundleMismatchError",
      ghostAddress: SEED_A_GHOST_ADDRESS,
    });
  });

  it("refuses a bundle with one changed byte", () => {
    const result = checkKeyBundle({
      ghostAddress: SEED_A_GHOST_ADDRESS,
      keyBundle: withByte(libraryAddress(SEED_A).bundle, 600, 0xff),
    });

    expect(result.isErr() && result.error).toMatchObject({ _tag: "KeyBundleMismatchError" });
  });

  it("refuses a bad address before it reads the bundle", () => {
    const result = checkKeyBundle({ ghostAddress: "gb1", keyBundle: "0x" });

    expect(result.isErr() && result.error).toMatchObject({ _tag: "InvalidGhostAddressError" });
  });
});

describe("keyBundleCommitment", () => {
  it("is the keccak256 of the bundle bytes that the directory stores", () => {
    expect(keyBundleCommitment(libraryAddress(SEED_A).bundle).unwrap()).toBe(SEED_A_COMMITMENT);
  });

  it("refuses a bundle that is not valid", () => {
    const result = keyBundleCommitment("0x01");

    expect(result.isErr() && result.error).toMatchObject({ reason: "length", length: 1 });
  });
});
