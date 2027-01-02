import { setTimeout as sleep } from "node:timers/promises";
import { Result } from "better-result";
import { expect } from "vite-plus/test";
import { EMPTY_SSE_BUFFER, readSseEvents } from "../src/index.ts";
import type { SseEvent } from "../src/index.ts";

export type FeedReader = {
  readonly status: number;
  readonly contentType: string | null;
  readonly events: () => ReadonlyArray<SseEvent>;
  readonly raw: () => string;
  readonly waitFor: (count: number) => Promise<ReadonlyArray<SseEvent>>;
  readonly close: () => void;
};

const readers: Array<FeedReader> = [];

export const closeFeeds = (): void => {
  for (const reader of readers.splice(0)) {
    reader.close();
  }
};

const WAIT_STEP_MS = 10;
const WAIT_LIMIT_MS = 5000;

export const subscribe = async (baseUrl: string): Promise<FeedReader> => {
  const controller = new AbortController();
  const response = await fetch(`${baseUrl}/pending`, { signal: controller.signal });
  let buffer = EMPTY_SSE_BUFFER;
  let raw = "";
  const received: Array<SseEvent> = [];
  const decoder = new TextDecoder();
  const body = response.body ?? expect.fail("The feed has no body.");
  const reader = body.getReader();
  const pump = async (): Promise<void> => {
    for (;;) {
      const chunk = await Result.tryPromise(() => reader.read());
      if (chunk.isErr() || chunk.value.done) {
        return;
      }
      const text = decoder.decode(chunk.value.value, { stream: true });
      raw += text;
      const read = readSseEvents(buffer, text);
      buffer = read.buffer;
      received.push(...read.events);
    }
  };
  const pumping = pump();
  const waitFor = async (count: number): Promise<ReadonlyArray<SseEvent>> => {
    for (let waited = 0; waited < WAIT_LIMIT_MS; waited += WAIT_STEP_MS) {
      if (received.length >= count) {
        return received;
      }
      await sleep(WAIT_STEP_MS);
    }
    return expect.fail(`The feed gave ${received.length} events, not ${count}.`);
  };
  const feed: FeedReader = {
    status: response.status,
    contentType: response.headers.get("content-type"),
    events: () => received,
    raw: () => raw,
    waitFor,
    close: () => {
      controller.abort();
      void pumping;
    },
  };
  readers.push(feed);
  return feed;
};
