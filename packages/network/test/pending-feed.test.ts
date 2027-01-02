import { Result } from "better-result";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { decodePendingResult, ResultNotLandedError } from "../src/index.ts";
import type { PendingResult } from "../src/index.ts";
import { TEST_NODES } from "./committee-keys.ts";
import { committed, startCommittee, stopAll, stopped } from "./committee-nodes.ts";
import type { FeedReader } from "./feed-reader.ts";
import { closeFeeds, subscribe } from "./feed-reader.ts";

afterEach(async () => {
  closeFeeds();
  await stopAll();
});

const urlOf = (port: number): string => `http://127.0.0.1:${port}`;

const pendingResults = async (
  feed: FeedReader,
  count: number,
): Promise<ReadonlyArray<PendingResult>> =>
  (await feed.waitFor(count)).map((event) => {
    expect(event.event).toBe("result");
    const decoded = decodePendingResult(JSON.parse(event.data));
    return decoded.isOk() ? decoded.value : expect.fail(decoded.error.message);
  });

const NOT_LANDED = () =>
  Promise.resolve(
    Result.err(new ResultNotLandedError({ nonce: 0n, message: "The test holds the result." })),
  );

describe("GET /pending", () => {
  it("is an event stream", async () => {
    const { leader } = await startCommittee();
    const feed = await subscribe(urlOf(leader.port));
    expect(feed.status).toBe(200);
    expect(feed.contentType).toContain("text/event-stream");
  });

  it("gives each signed result on the feed of every node, with the public keys", async () => {
    const { leader, nodes } = await startCommittee();
    const ports = [leader.port, nodes[2]?.port ?? 0, nodes[3]?.port ?? 0];
    const feeds = await Promise.all(ports.map((port) => subscribe(urlOf(port))));
    const result = await committed(leader, "shield-1");
    for (const feed of feeds) {
      const [pending] = await pendingResults(feed, 1);
      expect(pending?.digest).toBe(result.digest);
      expect(pending?.fields).toEqual(result.fields);
      expect(pending?.signatures).toEqual(
        result.signatures.map((signed) => ({
          nodeId: signed.nodeId,
          publicKey: TEST_NODES[signed.nodeId - 1]?.publicKey,
          signature: signed.signature,
        })),
      );
    }
  });

  it("gives the result that waits to land to a relayer that subscribes later", async () => {
    const { leader } = await startCommittee({ land: NOT_LANDED });
    const submitted = await leader.submit({ kind: "commitShields", input: { value: "shield-1" } });
    expect(submitted.isErr() && submitted.error._tag).toBe("ResultNotLandedError");
    const feed = await subscribe(urlOf(leader.port));
    const [pending] = await pendingResults(feed, 1);
    expect(pending?.fields.nonce).toBe(0n);
  });

  it("stops giving a result on the Leader feed after it lands", async () => {
    const { leader } = await startCommittee();
    await committed(leader, "shield-1");
    const feed = await subscribe(urlOf(leader.port));
    await committed(leader, "shield-2");
    const results = await pendingResults(feed, 1);
    expect(results.map((pending) => pending.fields.nonce)).toEqual([1n]);
  });

  it("still gives results on the Leader feed when a co-signer is stopped", async () => {
    const { leader, nodes } = await startCommittee({ nodes: { 3: { url: await stopped() } } });
    const feeds = await Promise.all(
      [leader.port, nodes[2]?.port ?? 0].map((port) => subscribe(urlOf(port))),
    );
    await committed(leader, "shield-1");
    for (const feed of feeds) {
      const [pending] = await pendingResults(feed, 1);
      expect(pending?.signatures.map((signed) => signed.nodeId)).toEqual([1, 2]);
    }
  });
});
