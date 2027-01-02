import { keccak256 } from "viem";
import { describe, expect, it } from "vite-plus/test";
import type { ProofStore } from "../src/index.ts";
import { testProof } from "./archive-uploads.ts";

export const describeProofStore = (name: string, open: () => Promise<ProofStore>): void => {
  describe(`the ${name} proof store`, () => {
    it("gives back the bytes of a stored proof", async () => {
      const store = await open();
      const proof = testProof(11);
      const proofHash = keccak256(proof);

      const put = await store.put(proofHash, proof);
      const got = await store.get(proofHash);

      expect(put.isOk()).toBe(true);
      expect(got.isOk() ? got.value : expect.fail("read failed")).toEqual(proof);
    });

    it("gives nothing for a proof that it does not hold", async () => {
      const store = await open();

      const got = await store.get(keccak256(testProof(Math.floor(Math.random() * 256), 17)));

      expect(got.isOk() ? got.value : expect.fail("read failed")).toBeUndefined();
    });

    it("keeps the last bytes when a proof is stored 2 times", async () => {
      const store = await open();
      const proof = testProof(12);
      const proofHash = keccak256(proof);

      await store.put(proofHash, proof.with(0, 1));
      await store.put(proofHash, proof);
      const got = await store.get(proofHash);

      expect(got.isOk() ? got.value : expect.fail("read failed")).toEqual(proof);
    });
  });
};
