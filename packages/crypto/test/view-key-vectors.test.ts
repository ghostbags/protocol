import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initSync, nullifier, owner, selfChannel, spendingKey } from "@orbinum/crypto";
import { hexToBytes } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  decodeViewKey,
  encodeViewKey,
  formatVectorFile,
  parseViewKeyVectors,
  VIEW_KEY_CASES,
  viewKeyVectorFile,
} from "../src/index.ts";
import type {
  InvalidViewKeyVector,
  ValidViewKeyVector,
  ViewKey,
  ViewKeyVector,
} from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/view-keys.json", import.meta.url);

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

const readVectors = (): ReadonlyArray<ViewKeyVector> => {
  const result = parseViewKeyVectors(readFileSync(VECTOR_FILE, "utf8"));
  return result.isErr() ? expect.fail(result.error.message) : result.value;
};

const valid = readVectors().filter((vector): vector is ValidViewKeyVector => vector.valid);
const invalid = readVectors().filter((vector): vector is InvalidViewKeyVector => !vector.valid);

const decoded = (text: string): ViewKey =>
  decodeViewKey(text).match({
    ok: (viewKey) => viewKey,
    err: (error) => expect.fail(error.message),
  });

describe("View key vectors", () => {
  it("is the output of the vector generator", () => {
    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(
      formatVectorFile(viewKeyVectorFile(VIEW_KEY_CASES)),
    );
  });

  it("has valid and invalid View keys", () => {
    expect(valid.length).toBeGreaterThan(1);
    expect(invalid.length).toBeGreaterThan(1);
  });

  it.each(valid.map((vector) => [vector.name, vector] as const))(
    "decodes and encodes again: %s",
    (_, vector) => {
      expect(decoded(vector.text)).toStrictEqual(vector.viewKey);
      expect(encodeViewKey(decoded(vector.text)).unwrap()).toBe(vector.text);
    },
  );

  it.each(valid.map((vector) => [vector.name, vector] as const))(
    "holds the owner, self channel and nullifiers of the Bag seed and not its spending key: %s",
    (_, vector) => {
      const seed = hexToBytes(vector.bagSeed);
      const sk = spendingKey(seed, 0);
      const viewKey = decoded(vector.text);

      expect(viewKey.owner).toBe(owner(sk));
      expect(viewKey.selfChannel).toBe(selfChannel(seed, 0));
      expect(viewKey.notes.map((note) => note.nullifier)).toStrictEqual(
        viewKey.notes.map((note) => `0x${nullifier(note.commitment.slice(2), sk)}`),
      );
      expect(JSON.stringify(viewKey)).not.toContain(sk);
    },
  );

  it.each(invalid.map((vector) => [vector.name, vector] as const))("refuses: %s", (_, vector) => {
    expect(decodeViewKey(vector.text)).toMatchObject({
      error: { _tag: "InvalidViewKeyError", reason: vector.reason },
    });
  });
});
