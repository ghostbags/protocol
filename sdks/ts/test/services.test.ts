import { describe, expect, it } from "vite-plus/test";
import { fallback, http } from "../src/index.ts";
import type { Fetch } from "../src/index.ts";
import { getFromService } from "../src/services/get-from-service.ts";

const down: Fetch = () => Promise.reject(new TypeError("fetch failed"));

const answering =
  (status: number, body: unknown): Fetch =>
  () =>
    Promise.resolve(Response.json(body, { status }));

describe("getFromService", () => {
  it("gives the body of the first service that answers", async () => {
    const answer = await getFromService(
      fallback([
        http("https://one.example", { fetch: down }),
        http("https://two.example", { fetch: answering(200, { ok: true }) }),
      ]),
      "/health",
    );

    expect(answer.isOk() ? answer.value : answer.error).toStrictEqual({
      status: 200,
      body: { ok: true },
    });
  });

  it("returns a tagged error with one tagged failure for each service", async () => {
    const answer = await getFromService(
      fallback([
        http("https://one.example", { fetch: down }),
        http("https://two.example", { fetch: answering(503, {}) }),
      ]),
      "/health",
    );

    const error = answer.isErr() ? answer.error : expect.fail("every service fails");
    expect(error._tag).toBe("ServiceRequestsFailedError");
    expect(error.failures.map((failure) => [failure._tag, failure.url])).toStrictEqual([
      ["ServiceRequestFailedError", "https://one.example"],
      ["ServiceRequestFailedError", "https://two.example"],
    ]);
    expect(error.failures[0]?.cause).toBeInstanceOf(TypeError);
  });
});
