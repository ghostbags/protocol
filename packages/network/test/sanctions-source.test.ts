import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { isSanctioned, loadSanctionsList, sanctionsSource } from "../src/index.ts";
import type { FetchText } from "../src/index.ts";

const SDN = readFileSync(new URL("fixtures/sdn-sample.xml", import.meta.url), "utf8");
const URL_A = "https://lists.example/sdn.xml";
const LISTED = "0x252a8bd2319d8a555b872990601221b3a2053bce";
const DENIED = "0x00000000000000000000000000000000000000aA";
const NOW = new Date("2027-01-02T10:00:00Z");

type Answer = { readonly status: number; readonly body: string } | "network-error";

const fakeFetch = (
  answers: ReadonlyArray<Answer>,
): FetchText & { readonly urls: ReadonlyArray<string> } => {
  const urls: Array<string> = [];
  const fetchText: FetchText = (url) => {
    const answer = answers[urls.length] ?? "network-error";
    urls.push(url);
    return answer === "network-error"
      ? Promise.reject(new TypeError("fetch failed"))
      : Promise.resolve(new Response(answer.body, { status: answer.status }));
  };
  return Object.assign(fetchText, { urls });
};

describe("the sanctions list source", () => {
  it("loads the list from its URL", async () => {
    const fetchText = fakeFetch([{ status: 200, body: SDN }]);
    const loaded = await loadSanctionsList(URL_A, fetchText);
    expect(loaded.isOk() && isSanctioned(loaded.value, LISTED)).toBe(true);
    expect(fetchText.urls).toEqual([URL_A]);
  });

  it("refuses an answer that is not 200 or is not a list", async () => {
    const notOk = await loadSanctionsList(URL_A, fakeFetch([{ status: 503, body: SDN }]));
    expect(notOk.isErr() && notOk.error._tag).toBe("SanctionsListFetchError");
    const notList = await loadSanctionsList(URL_A, fakeFetch([{ status: 200, body: "<html/>" }]));
    expect(notList.isErr() && notList.error._tag).toBe("SanctionsListFormatError");
    const down = await loadSanctionsList(URL_A, fakeFetch(["network-error"]));
    expect(down.isErr() && down.error._tag).toBe("SanctionsListFetchError");
  });

  it("keeps the query and the user info of the URL out of its error", async () => {
    const secretUrl = "https://reader:hunter2@lists.example/sdn.xml?token=abc123";
    const failed = await loadSanctionsList(secretUrl, fakeFetch([{ status: 401, body: "" }]));
    const error = failed.isErr() ? failed.error : expect.fail("The load did not fail.");
    expect(error.message).toContain("https://lists.example/sdn.xml");
    expect(JSON.stringify(error)).not.toMatch(/hunter2|abc123/);
  });

  it("adds the deny list and keeps the time of the last good load", async () => {
    const source = sanctionsSource({
      url: URL_A,
      denyList: [DENIED],
      fetchText: fakeFetch([{ status: 200, body: SDN }]),
      now: () => NOW,
    });
    expect(source.current()).toBeUndefined();
    await source.refresh();
    const current = source.current();
    expect(current?.updatedAt).toEqual(NOW);
    expect(current !== undefined && isSanctioned(current.list, DENIED)).toBe(true);
    expect(current !== undefined && isSanctioned(current.list, LISTED)).toBe(true);
  });

  it("keeps the last good list when a refresh fails", async () => {
    const source = sanctionsSource({
      url: URL_A,
      denyList: [],
      fetchText: fakeFetch([
        { status: 200, body: SDN },
        "network-error",
        { status: 200, body: "" },
      ]),
      now: () => NOW,
    });
    await source.refresh();
    const failedOnce = await source.refresh();
    const failedTwice = await source.refresh();
    expect(failedOnce.isErr() && failedTwice.isErr()).toBe(true);
    expect(source.current()?.list.addresses).toHaveLength(4);
  });
});
