import { describe, expect, it } from "vite-plus/test";
import {
  appendToFrontier,
  channelTagWindow,
  EMPTY_LEAF,
  EMPTY_NOTE_FRONTIER,
  frontierRoot,
  noteNullifier,
  openChannelNote,
} from "../src/index.ts";

const CHANNEL = "11".repeat(32);

describe("notes and the note frontier before the @orbinum/crypto WASM module is loaded", () => {
  it("give a CryptoNotLoadedError", () => {
    const memo = Uint8Array.from({ length: 101 }, (_, at) => (at === 0 ? 0x11 : 0));
    const results = [
      openChannelNote({
        owner: EMPTY_LEAF,
        channel: CHANNEL,
        messageNumber: 1,
        memo,
        commitment: EMPTY_LEAF,
      }),
      channelTagWindow(CHANNEL, 1, 4),
      noteNullifier(EMPTY_LEAF, EMPTY_LEAF),
      appendToFrontier(EMPTY_NOTE_FRONTIER, [EMPTY_LEAF, EMPTY_LEAF]),
      frontierRoot(EMPTY_NOTE_FRONTIER),
    ];

    results.forEach((result) => {
      expect(result.isErr() && result.error).toMatchObject({ _tag: "CryptoNotLoadedError" });
    });
  });
});
