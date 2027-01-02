import { createServer } from "node:http";
import type { Server } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { subscribePending } from "../src/index.ts";
import type { FeedSubscription } from "../src/index.ts";

type SilentFeed = {
  readonly url: string;
  readonly connections: () => number;
  readonly close: () => Promise<void>;
};

const servers: Array<SilentFeed> = [];
const subscriptions: Array<FeedSubscription> = [];

afterEach(async () => {
  await Promise.all(subscriptions.splice(0).map((subscription) => subscription.close()));
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

const portOf = (server: Readonly<Server>): number => {
  const address = server.address();
  return typeof address === "object" && address !== null ? address.port : 0;
};

const silentFeed = async (keepAliveMs: number | undefined): Promise<SilentFeed> => {
  let connections = 0;
  const timers: Array<NodeJS.Timeout> = [];
  const server = createServer((_request, response) => {
    connections += 1;
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(": open\n\n");
    if (keepAliveMs !== undefined) {
      timers.push(setInterval(() => response.write(": keep-alive\n\n"), keepAliveMs));
    }
  });
  await new Promise<void>((done) => {
    server.listen(0, "127.0.0.1", () => done());
  });
  const feed: SilentFeed = {
    url: `http://127.0.0.1:${portOf(server)}`,
    connections: () => connections,
    close: () =>
      new Promise((done) => {
        for (const timer of timers) {
          clearInterval(timer);
        }
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
  servers.push(feed);
  return feed;
};

const subscribe = (url: string, idleMs: number): FeedSubscription => {
  const subscription = subscribePending({ url, retryMs: 20, idleMs, onResult: () => undefined });
  subscriptions.push(subscription);
  return subscription;
};

const eventually = async (check: () => boolean, what: string): Promise<void> => {
  for (let waited = 0; waited < 5000; waited += 10) {
    if (check()) {
      return;
    }
    await sleep(10);
  }
  expect.fail(`Timed out: ${what}`);
};

describe("the feed client idle timeout", () => {
  it("drops a feed that sends nothing for the idle time and connects again", async () => {
    const feed = await silentFeed(undefined);
    const subscription = subscribe(feed.url, 150);
    await eventually(() => subscription.connected(), "connected");
    await eventually(() => !subscription.connected(), "dropped after the idle time");
    await eventually(() => feed.connections() >= 2, "a second connection");
  });

  it("keeps a feed that sends keep-alive lines", async () => {
    const feed = await silentFeed(40);
    const subscription = subscribe(feed.url, 150);
    await eventually(() => subscription.connected(), "connected");
    await sleep(500);
    expect(subscription.connected()).toBe(true);
    expect(feed.connections()).toBe(1);
  });
});
