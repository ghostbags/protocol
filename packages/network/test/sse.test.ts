import { describe, expect, it } from "vite-plus/test";
import { EMPTY_SSE_BUFFER, readSseEvents } from "../src/index.ts";

describe("readSseEvents", () => {
  it("reads events that end with a blank line", () => {
    const read = readSseEvents(
      EMPTY_SSE_BUFFER,
      'event: result\nid: 7\ndata: {"a":1}\n\nevent: result\ndata: 2\n\n',
    );
    expect(read.events).toEqual([
      { event: "result", id: "7", data: '{"a":1}' },
      { event: "result", data: "2" },
    ]);
    expect(read.buffer).toBe("");
  });

  it("keeps a part of an event until the rest arrives", () => {
    const first = readSseEvents(EMPTY_SSE_BUFFER, "event: result\nda");
    expect(first.events).toEqual([]);
    const second = readSseEvents(first.buffer, "ta: x\r\n\r\n");
    expect(second.events).toEqual([{ event: "result", data: "x" }]);
  });

  it("joins data lines with a line break and skips comments", () => {
    const read = readSseEvents(EMPTY_SSE_BUFFER, ": keep-alive\n\ndata: a\ndata:b\n\n");
    expect(read.events).toEqual([{ event: "message", data: "a\nb" }]);
  });
});
