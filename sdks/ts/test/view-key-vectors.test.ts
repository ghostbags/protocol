import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { EMPTY_NOTE_FRONTIER, parseViewKeyVectors } from "@ghostbags/crypto";
import type { ValidViewKeyVector, ViewKey } from "@ghostbags/crypto";
import { hexToBytes } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { exportViewKey, loadCrypto, openBag } from "../src/index.ts";
import type { BagNote, BagState } from "../src/index.ts";

beforeAll(async () => {
  const require = createRequire(import.meta.url);
  await loadCrypto({
    wasm: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")),
  });
});

const VECTORS = parseViewKeyVectors(
  readFileSync(new URL("../../../vectors/view-keys.json", import.meta.url), "utf8"),
).match({
  ok: (vectors) => vectors.filter((vector): vector is ValidViewKeyVector => vector.valid),
  err: (error) => expect.fail(error.message),
});

const noteOf = (note: ViewKey["notes"][number], leafIndex: number): BagNote => ({
  leafIndex,
  commitment: note.commitment,
  nullifier: note.nullifier,
  token: "0x0000000000000000000000000000000000000001",
  asset: 1,
  value: 1n,
  blinding: "00".repeat(48),
  channel: "self",
  messageNumber: 1,
  blockNumber: 1n,
  transactionHash: `0x${"00".repeat(32)}`,
  spent: false,
});

const stateOf = (viewKey: ViewKey): BagState => ({
  chainId: viewKey.chainId,
  pool: viewKey.pool,
  owner: viewKey.owner,
  tree: EMPTY_NOTE_FRONTIER,
  root: `0x${"00".repeat(48)}`,
  channels: { ...viewKey.channels, nextOutgoingIndex: viewKey.channels.outbound.length },
  tokens: [],
  notes: viewKey.notes.map(noteOf),
});

describe("exportViewKey with the view-keys vectors", () => {
  it("has valid vectors", () => {
    expect(VECTORS.length).toBeGreaterThan(0);
  });

  it.each(VECTORS.map((vector) => [vector.name, vector] as const))(
    "gives the vector text for %s",
    (_, vector) => {
      const bag = openBag(hexToBytes(vector.bagSeed));

      expect(bag.owner).toBe(vector.viewKey.owner);
      expect(exportViewKey(bag, stateOf(vector.viewKey))).toBe(vector.text);
    },
  );
});
