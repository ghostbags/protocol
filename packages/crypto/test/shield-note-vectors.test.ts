import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  channelTags,
  commitmentFromHidden,
  hiddenOwner,
  initSync,
  openTagged,
  owner,
  selfChannel,
  spendingKey,
} from "@orbinum/crypto";
import { hexToBytes } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  formatVectorFile,
  parseShieldNoteVectors,
  SHIELD_NOTE_CASES,
  shieldNoteVectorFile,
} from "../src/index.ts";
import type { ShieldNoteVector } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/shield-notes.json", import.meta.url);

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

const readVectors = (): ReadonlyArray<ShieldNoteVector> => {
  const result = parseShieldNoteVectors(readFileSync(VECTOR_FILE, "utf8"));
  return result.isErr() ? expect.fail(result.error.message) : result.value;
};

const named = (vectors: ReadonlyArray<ShieldNoteVector>) =>
  vectors.map((vector) => [vector.name, vector] as const);

describe("shield note vectors", () => {
  const vectors = readVectors();

  it("is the output of the vector generator", () => {
    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(
      formatVectorFile(shieldNoteVectorFile(SHIELD_NOTE_CASES)),
    );
  });

  it.each(named(vectors))("%s has the owner and self channel of the bag", (_name, vector) => {
    const seed = hexToBytes(vector.bagSeed);

    expect(vector.owner).toBe(owner(spendingKey(seed, 0)));
    expect(vector.selfChannel).toBe(selfChannel(seed, 0));
  });

  it.each(named(vectors))(
    "%s has a 101-byte tagged memo that opens to the note",
    (_name, vector) => {
      const memo = hexToBytes(vector.memo);
      const tags: unknown = JSON.parse(channelTags(vector.selfChannel, vector.messageNumber, 1));

      expect(memo).toHaveLength(101);
      expect(memo[0]).toBe(0x11);
      expect(vector.memoTag).toBe(`0x${Buffer.from(memo.slice(1, 17)).toString("hex")}`);
      expect(tags).toEqual([vector.memoTag.slice(2)]);
      expect(
        JSON.parse(openTagged(vector.selfChannel, vector.messageNumber, memo) ?? "null"),
      ).toEqual({ value: vector.value, asset: vector.asset, blinding: vector.blinding });
    },
  );

  it.each(named(vectors))("%s has the hidden owner and the commitment", (_name, vector) => {
    const hidden = hiddenOwner(vector.owner, vector.blinding);

    expect(vector.hiddenOwner).toBe(`0x${hidden}`);
    expect(vector.commitment).toBe(commitmentFromHidden(vector.value, vector.asset, hidden));
  });
});
