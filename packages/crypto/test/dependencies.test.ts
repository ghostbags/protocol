import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { airIds, initSync } from "@orbinum/crypto";
import * as xlayerPqc from "xlayer-pqc/ml-dsa";
import { describe, expect, it } from "vite-plus/test";

const require = createRequire(import.meta.url);

describe("pinned crypto libraries", () => {
  it("loads the @orbinum/crypto WASM build in Node", () => {
    const wasm = readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm"));
    initSync({ module: wasm });
    expect(airIds()).toBeTruthy();
  });

  it("makes the same ML-DSA-65 key as xlayer-pqc for the same seed", () => {
    const seed = new Uint8Array(32).fill(7);
    const noble = ml_dsa65.keygen(seed);
    const reference = xlayerPqc.keygenFromSeed(seed);

    expect(noble.publicKey).toHaveLength(1952);
    expect(noble.publicKey).toEqual(reference.publicKey);
    expect(noble.secretKey).toEqual(reference.secretKey);
  });
});
