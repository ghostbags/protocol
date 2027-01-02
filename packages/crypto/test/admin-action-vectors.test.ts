import { readFileSync } from "node:fs";
import { keccak256 } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { keygenFromSeed as mlDsaKeygen } from "xlayer-pqc/ml-dsa";
import {
  encodeVerifyInput,
  fromHex,
  keygenFromSeed,
  SLH_DSA_PRECOMPILE_ADDRESS_HEX,
  toHex,
  verify,
} from "xlayer-pqc/slh-dsa";
import {
  ADMIN_ACTION_CASES,
  adminActionData,
  adminActionDigest,
  adminActionVectorFile,
  parseAdminActionVectors,
} from "../src/index.ts";
import type { AdminActionVector } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/admin-actions.json", import.meta.url);
const VALID = "0x0000000000000000000000000000000000000000000000000000000000000001";

const readVectors = (): ReadonlyArray<AdminActionVector> =>
  parseAdminActionVectors(readFileSync(VECTOR_FILE, "utf8")).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

const vectors = readVectors();

const pairs = vectors.map((vector, at) => [vector.name, vector, ADMIN_ACTION_CASES[at]] as const);

const committeeKeyHash = (byte: number) =>
  keccak256(mlDsaKeygen(new Uint8Array(32).fill(byte)).publicKey);

describe("admin action vectors", () => {
  it("has one vector for each case, each with its own nonce", () => {
    expect(vectors.map((vector) => vector.action)).toEqual([
      "pause",
      "unpause",
      "setLimits",
      "setProtocolFee",
      "setToken",
      "setToken",
      "setCommitteeKeys",
      "setScreenerKey",
      "cancel",
    ]);
    expect(vectors.map((vector) => vector.nonce)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
    ]);
  });

  it.each(pairs)("%s signs the digest of its case", (_name, vector, testCase) => {
    const fields = testCase ?? expect.fail("no case for this vector");

    expect(vector.data).toBe(adminActionData(fields.action).unwrap());
    expect(vector.digest).toBe(adminActionDigest(fields).unwrap());
    expect(vector.chainId).toBe("31337");
    expect(vector.admin).toBe("0x5eed0000000000000000000000000000000000ad");
  });

  it.each(pairs)("%s is a signature that the X Layer PQ SDK accepts", (_name, vector) => {
    const { publicKey } = keygenFromSeed(fromHex(vector.seed));
    const digest = fromHex(vector.digest);
    const signature = fromHex(vector.signature);

    expect(vector.publicKey).toBe(toHex(publicKey));
    expect(verify(publicKey, digest, signature)).toBe(true);
    expect(vector.input).toBe(toHex(encodeVerifyInput(publicKey, digest, signature)));
    expect(vector.precompile).toBe(SLH_DSA_PRECOMPILE_ADDRESS_HEX);
    expect(vector.output).toBe(VALID);
  });

  it("moves the Committee to the test Committee keys and cancels the limits change", () => {
    const committee = ADMIN_ACTION_CASES.find(
      (testCase) => testCase.action.kind === "setCommitteeKeys",
    );
    const limits = vectors.find((vector) => vector.action === "setLimits");

    expect(committee?.action).toEqual({
      kind: "setCommitteeKeys",
      keyHashes: [committeeKeyHash(0x11), committeeKeyHash(0x12), committeeKeyHash(0x13)],
    });
    expect(vectors.at(-1)?.data).toBe(limits?.digest);
  });

  it("is the output of the vector generator for its first case", () => {
    const [first] = vectors;
    const generated = adminActionVectorFile(ADMIN_ACTION_CASES.slice(0, 1)).vectors[0];

    expect(generated).toEqual(first);
  });
});
