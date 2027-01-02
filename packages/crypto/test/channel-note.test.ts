import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initSync, noteCommitment, owner, sealTagged } from "@orbinum/crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  channelTagWindow,
  noteNullifier,
  openChannelNote,
  parseShieldNoteVectors,
  parseTransferProofVectors,
  sealChannelNote,
} from "../src/index.ts";
import type { ShieldNoteVector, TransferProofVector } from "../src/index.ts";

const VECTORS_DIR = new URL("../../../vectors/", import.meta.url);

const shieldNotes = (): ReadonlyArray<ShieldNoteVector> =>
  parseShieldNoteVectors(readFileSync(new URL("shield-notes.json", VECTORS_DIR), "utf8")).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

const shieldNote = (index: number): ShieldNoteVector =>
  shieldNotes()[index] ?? expect.fail(`no shield note vector ${index}`);

const transferProof = (): TransferProofVector =>
  parseTransferProofVectors(
    readFileSync(new URL("transfer-proofs.json", VECTORS_DIR), "utf8"),
  ).match({
    ok: (vectors) => vectors[0] ?? expect.fail("no transfer proof vector"),
    err: (error) => expect.fail(error.message),
  });

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex.slice(2), "hex"));

const openVector = (vector: ShieldNoteVector, changes: Partial<ShieldNoteVector> = {}) => {
  const used = { ...vector, ...changes };
  return openChannelNote({
    owner: used.owner,
    channel: used.selfChannel,
    messageNumber: used.messageNumber,
    memo: bytes(used.memo),
    commitment: used.commitment,
  }).unwrap();
};

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

describe("openChannelNote", () => {
  it("opens a shield note memo of the vectors to its note", () => {
    shieldNotes().forEach((vector) => {
      expect(openVector(vector)).toStrictEqual({
        status: "opened",
        note: { value: BigInt(vector.value), asset: vector.asset, blinding: vector.blinding },
      });
    });
  });

  it("does not open the memo with another message number", () => {
    const vector = shieldNote(0);

    expect(openVector(vector, { messageNumber: vector.messageNumber + 1 })).toStrictEqual({
      status: "not-opened",
    });
  });

  it("does not open a memo with a changed byte", () => {
    const vector = shieldNote(0);
    const memo = `${vector.memo.slice(0, -2)}${vector.memo.endsWith("00") ? "01" : "00"}`;

    expect(openVector(vector, { memo: `0x${memo.slice(2)}` })).toStrictEqual({
      status: "not-opened",
    });
  });

  it("finds a note whose commitment is not the leaf commitment", () => {
    const [first, second] = [shieldNote(0), shieldNote(1)];

    expect(openVector(first, { commitment: second.commitment })).toStrictEqual({
      status: "wrong-commitment",
      note: { value: BigInt(first.value), asset: first.asset, blinding: first.blinding },
    });
  });

  it("does not open a memo whose note has asset 0, which no token has", () => {
    const vector = shieldNote(0);
    const memo = sealTagged(
      vector.selfChannel,
      7,
      JSON.stringify({ value: vector.value, asset: 0, blinding: vector.blinding }),
    );

    expect(
      openChannelNote({
        owner: vector.owner,
        channel: vector.selfChannel,
        messageNumber: 7,
        memo,
        commitment: vector.commitment,
      }).unwrap(),
    ).toStrictEqual({ status: "not-opened" });
  });
});

describe("sealChannelNote", () => {
  it("seals the note of each vector to the memo of the vector", () => {
    shieldNotes().forEach((vector) => {
      const memo = sealChannelNote({
        channel: vector.selfChannel,
        messageNumber: vector.messageNumber,
        note: { value: BigInt(vector.value), asset: vector.asset, blinding: vector.blinding },
      }).unwrap();

      expect(`0x${Buffer.from(memo).toString("hex")}`).toBe(vector.memo);
    });
  });

  it("seals a note of value 0 that openChannelNote opens", () => {
    const vector = shieldNote(0);
    const note = { value: 0n, asset: vector.asset, blinding: vector.blinding };
    const memo = sealChannelNote({
      channel: vector.selfChannel,
      messageNumber: 9,
      note,
    }).unwrap();

    const opened = openChannelNote({
      owner: vector.owner,
      channel: vector.selfChannel,
      messageNumber: 9,
      memo,
      commitment: noteCommitment("0", vector.asset, vector.owner, vector.blinding),
    }).unwrap();

    expect(opened).toStrictEqual({ status: "opened", note });
  });
});

describe("channelTagWindow", () => {
  it("has the memo tag of each vector at its message number", () => {
    shieldNotes().forEach((vector) => {
      const tags = channelTagWindow(vector.selfChannel, 1, vector.messageNumber + 3).unwrap();

      expect(tags).toHaveLength(vector.messageNumber + 3);
      expect(tags[vector.messageNumber - 1]).toBe(vector.memoTag);
      expect(tags.filter((tag) => tag === vector.memoTag)).toHaveLength(1);
    });
  });
});

describe("noteNullifier", () => {
  it("is the nullifier that the prover puts in the statement for the spent note", () => {
    const vector = transferProof();
    const input = vector.witness.inputs[0] ?? expect.fail("no input");
    const commitment = noteCommitment(
      input.value,
      vector.witness.asset,
      owner(input.sk),
      input.blinding,
    );

    expect(noteNullifier(commitment, input.sk).unwrap()).toBe(vector.statement.nullifiers[0]);
  });
});
