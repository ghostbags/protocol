import { setTimeout as sleep } from "node:timers/promises";
import { Result } from "better-result";
import type { PendingResult } from "../shared/pending-result.ts";
import { decodePendingResult, PENDING_EVENT } from "../shared/pending-result.ts";
import type { SseEvent } from "../shared/sse.ts";
import { EMPTY_SSE_BUFFER, readSseEvents } from "../shared/sse.ts";

export const PENDING_FEED_PATH = "/pending";

export type FeedSubscriptionDeps = {
  readonly url: string;
  readonly retryMs: number;
  readonly onResult: (result: PendingResult) => void;
};

export type FeedSubscription = {
  readonly connected: () => boolean;
  readonly close: () => Promise<void>;
};

export const pendingFeedUrl = (baseUrl: string): string =>
  `${baseUrl.replace(/\/+$/, "")}${PENDING_FEED_PATH}`;

const pendingResultOf = (event: SseEvent): PendingResult | undefined =>
  event.event === PENDING_EVENT
    ? Result.try(() => decodePendingResult(JSON.parse(event.data)))
        .andThen((decoded) => decoded)
        .unwrapOr(undefined)
    : undefined;

type Chunk = { readonly done: boolean; readonly text: string };

type ChunkReader = {
  readonly read: () => Promise<Chunk>;
};

const openStream = async (fetchFeed: () => Promise<Response>): Promise<ChunkReader | undefined> => {
  const response = await fetchFeed();
  const { body } = response;
  if (response.status !== 200 || body === null) {
    await body?.cancel();
    return undefined;
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  return {
    read: async () => {
      const chunk = await reader.read();
      return chunk.done
        ? { done: true, text: "" }
        : { done: false, text: decoder.decode(chunk.value, { stream: true }) };
    },
  };
};

const readUntilEnd = async (
  reader: ChunkReader,
  onEvent: (event: SseEvent) => void,
): Promise<void> => {
  let buffer = EMPTY_SSE_BUFFER;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) {
      return;
    }
    const read = readSseEvents(buffer, chunk.text);
    buffer = read.buffer;
    for (const event of read.events) {
      onEvent(event);
    }
  }
};

export const subscribePending = (deps: FeedSubscriptionDeps): FeedSubscription => {
  const controller = new AbortController();
  let connected = false;

  const onEvent = (event: SseEvent): void => {
    const result = pendingResultOf(event);
    if (result !== undefined) {
      deps.onResult(result);
    }
  };

  const readOnce = async (): Promise<void> => {
    const reader = await openStream(() =>
      fetch(pendingFeedUrl(deps.url), {
        headers: { accept: "text/event-stream" },
        signal: controller.signal,
      }),
    );
    if (reader === undefined) {
      return;
    }
    connected = true;
    await readUntilEnd(reader, onEvent);
  };

  const run = async (): Promise<void> => {
    while (!controller.signal.aborted) {
      await Result.tryPromise(readOnce);
      connected = false;
      await Result.tryPromise(() => sleep(deps.retryMs, undefined, { signal: controller.signal }));
    }
  };

  const running = run();

  return {
    connected: () => connected,
    close: async () => {
      controller.abort();
      await running;
    },
  };
};
