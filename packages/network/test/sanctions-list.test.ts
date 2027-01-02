import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { isSanctioned, parseSanctionsList, withDenyList } from "../src/index.ts";

const fixture = (name: string): string =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url), "utf8");

const listOf = (text: string) =>
  parseSanctionsList(text).match({
    ok: (list) => list,
    err: (error) => expect.fail(error.message),
  });

describe("the sanctions list", () => {
  it("takes every EVM digital currency address of the OFAC SDN XML, for any asset tag", () => {
    const list = listOf(fixture("sdn-sample.xml"));
    expect([...list.addresses].toSorted()).toEqual([
      "0x1cab8177ace78b1b6b1c393371f4f2dcae40cbeb",
      "0x252a8bd2319d8a555b872990601221b3a2053bce",
      "0x38735f03b30fbc022ddd06abed01f0ca823c6a94",
      "0x4f47bc496083c727c5fbe3ce9cdf2b0f6496270c",
    ]);
  });

  it("matches a depositor in any letter case", () => {
    const list = listOf(fixture("sdn-sample.xml"));
    expect(isSanctioned(list, "0x1CAB8177ACE78B1B6B1C393371F4F2DCAE40CBEB")).toBe(true);
    expect(isSanctioned(list, "0x1cab8177ace78b1b6b1c393371f4f2dcae40cbeb")).toBe(true);
    expect(isSanctioned(list, "0x000000000000000000000000000000000000dEaD")).toBe(false);
  });

  it("takes the EVM addresses of a JSON list of addresses", () => {
    const list = listOf(fixture("sanctioned-addresses.json"));
    expect([...list.addresses].toSorted()).toEqual([
      "0x0330070fd38ec3bb94f58fa55d40368271e9e54a",
      "0x038989cbb1710c72b9920dc4fa529158f463e72c",
    ]);
  });

  it("refuses a text that is not a sanctions list", () => {
    for (const text of ["", "<html><body>Service unavailable</body></html>", "{}", "[1, 2]"]) {
      const parsed = parseSanctionsList(text);
      expect(parsed.isErr() && parsed.error._tag).toBe("SanctionsListFormatError");
    }
  });

  it("refuses an SDN XML with no digital currency address", () => {
    const parsed = parseSanctionsList(
      '<?xml version="1.0"?><sdnList><publshInformation></publshInformation></sdnList>',
    );
    expect(parsed.isErr() && parsed.error._tag).toBe("SanctionsListFormatError");
  });

  it("adds a deny list to the sanctions list", () => {
    const list = withDenyList(listOf(fixture("sdn-sample.xml")), [
      "0x00000000000000000000000000000000000000aA",
    ]);
    expect(isSanctioned(list, "0x00000000000000000000000000000000000000AA")).toBe(true);
    expect(list.addresses.length).toBe(5);
  });
});
