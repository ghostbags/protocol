import { readFileSync } from "node:fs";
import { keccak256 } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { committeeReport, precompileInput } from "../src/index.ts";
import type { CommitteeCheck, CommitteeSignature } from "../src/index.ts";

type SignatureVector = {
  readonly node: number;
  readonly publicKey: `0x${string}`;
  readonly keyHash: `0x${string}`;
  readonly message: `0x${string}`;
  readonly signature: `0x${string}`;
  readonly input: `0x${string}`;
};

const isVectorList = (value: unknown): value is ReadonlyArray<SignatureVector> =>
  Array.isArray(value) &&
  value.every((item) => typeof item === "object" && item !== null && "input" in item);

const readVectors = (): ReadonlyArray<SignatureVector> => {
  const file: unknown = JSON.parse(
    readFileSync(new URL("../../../vectors/committee-signatures.json", import.meta.url), "utf8"),
  );
  const vectors =
    typeof file === "object" && file !== null && "vectors" in file ? file.vectors : undefined;
  return isVectorList(vectors) ? vectors : [];
};

const VECTORS = readVectors();

const ONE = `0x${"0".repeat(63)}1` as const;
const ZERO = `0x${"0".repeat(64)}` as const;
const DIGEST = `0x${"ab".repeat(32)}` as const;
const OTHER_DIGEST = `0x${"cd".repeat(32)}` as const;
const KEY_HASH = keccak256("0x01");

const signature = (node: number): CommitteeSignature => ({
  node,
  publicKey: "0x01",
  signature: "0x02",
});

const check = (overrides: Partial<CommitteeCheck> = {}): CommitteeCheck => ({
  digest: DIGEST,
  poolDigest: DIGEST,
  signatures: [1, 2, 3].map((node) => ({
    signature: signature(node),
    chainKeyHash: KEY_HASH,
    precompileOutput: ONE,
  })),
  committeeVerifierAccepts: true,
  landed: true,
  ...overrides,
});

describe("precompileInput", () => {
  it("is the public key, the signature and then the 32-byte digest", () => {
    expect(VECTORS.length).toBeGreaterThan(0);
    VECTORS.forEach((vector) => {
      expect(
        precompileInput(
          { node: vector.node, publicKey: vector.publicKey, signature: vector.signature },
          vector.message,
        ),
      ).toBe(vector.input);
    });
  });
});

describe("committeeReport", () => {
  it("accepts 3 valid signatures of known keys over the Pool digest and agrees with a landed result", () => {
    const report = committeeReport(check());

    expect(report.accepted).toBe(true);
    expect(report.validNodes).toEqual([1, 2, 3]);
    expect(report.agreesWithChain).toBe(true);
  });

  it("refuses a result with one bad signature, because the Pool needs every entry valid", () => {
    const base = check();
    const report = committeeReport({
      ...base,
      signatures: base.signatures.map((entry, at) =>
        at === 2 ? { ...entry, precompileOutput: ZERO } : entry,
      ),
    });

    expect(report.accepted).toBe(false);
    expect(report.validNodes).toEqual([1, 2]);
    expect(report.agreesWithChain).toBe(false);
  });

  it("refuses a signature whose public key is not the key of its node on chain", () => {
    const base = check();
    const report = committeeReport({
      ...base,
      signatures: base.signatures.map((entry, at) =>
        at === 0 ? { ...entry, chainKeyHash: `0x${"22".repeat(32)}` } : entry,
      ),
    });

    expect(report.accepted).toBe(false);
    expect(report.signatures[0]?.keyMatches).toBe(false);
  });

  it("refuses when its own digest is not the digest of the Pool", () => {
    const report = committeeReport(check({ poolDigest: OTHER_DIGEST }));

    expect(report.digestMatchesPool).toBe(false);
    expect(report.accepted).toBe(false);
  });

  it("refuses 1 signature, because the threshold is 2 of 3", () => {
    const base = check();
    const report = committeeReport({ ...base, signatures: base.signatures.slice(0, 1) });

    expect(report.accepted).toBe(false);
  });

  it("refuses nodes that are not in ascending order", () => {
    const base = check();
    const report = committeeReport({ ...base, signatures: base.signatures.toReversed() });

    expect(report.accepted).toBe(false);
  });

  it("agrees with the chain when it refuses a result that did not land", () => {
    const report = committeeReport(
      check({ poolDigest: OTHER_DIGEST, committeeVerifierAccepts: false, landed: false }),
    );

    expect(report.accepted).toBe(false);
    expect(report.agreesWithChain).toBe(true);
  });
});
