import { describe, expect, it } from "vite-plus/test";
import {
  formatAmount,
  InvalidAmountTextError,
  InvalidDecimalsError,
  isGhostBagsError,
  parseAmount,
} from "../src/index.ts";

describe("parseAmount", () => {
  it("reads decimal text as base units of a 6-decimal token", () => {
    expect(parseAmount("40")).toBe(40_000_000n);
    expect(parseAmount("0.5")).toBe(500_000n);
    expect(parseAmount("12.345678")).toBe(12_345_678n);
    expect(parseAmount("0.000001")).toBe(1n);
    expect(parseAmount("0")).toBe(0n);
  });

  it("reads text with the decimals of another token", () => {
    expect(parseAmount("1.5", 18)).toBe(1_500_000_000_000_000_000n);
    expect(parseAmount("7", 0)).toBe(7n);
  });

  it.each(["", " 1", "1 ", "-1", "+1", "1.", ".5", "1e3", "1,5", "0x10", "1.2.3", "abc"])(
    "refuses %j with InvalidAmountTextError",
    (text) => {
      expect(() => parseAmount(text)).toThrow(
        expect.objectContaining({ _tag: "InvalidAmountTextError", text, decimals: 6 }),
      );
    },
  );

  it("throws a Ghost Bags error", () => {
    expect(() => parseAmount("x")).toThrow(InvalidAmountTextError);
    expect(isGhostBagsError(new InvalidAmountTextError({ text: "x", decimals: 6 }))).toBe(true);
    expect(isGhostBagsError(new InvalidDecimalsError({ decimals: -1 }))).toBe(true);
  });

  it("refuses more fraction digits than the token has", () => {
    expect(() => parseAmount("1.0000001")).toThrow(
      expect.objectContaining({ _tag: "InvalidAmountTextError", text: "1.0000001", decimals: 6 }),
    );
    expect(() => parseAmount("1.5", 0)).toThrow(
      expect.objectContaining({ _tag: "InvalidAmountTextError", decimals: 0 }),
    );
  });

  it.each([-1, 1.5, 256, Number.NaN])(
    "refuses %d decimals with InvalidDecimalsError",
    (decimals) => {
      expect(() => parseAmount("1", decimals)).toThrow(
        expect.objectContaining({ _tag: "InvalidDecimalsError", decimals }),
      );
    },
  );
});

describe("formatAmount", () => {
  it("writes base units of a 6-decimal token as decimal text with no trailing zeros", () => {
    expect(formatAmount(40_000_000n)).toBe("40");
    expect(formatAmount(500_000n)).toBe("0.5");
    expect(formatAmount(12_345_678n)).toBe("12.345678");
    expect(formatAmount(1n)).toBe("0.000001");
    expect(formatAmount(0n)).toBe("0");
    expect(formatAmount(-1_500_000n)).toBe("-1.5");
  });

  it("writes base units with the decimals of another token", () => {
    expect(formatAmount(1_500_000_000_000_000_000n, 18)).toBe("1.5");
    expect(formatAmount(7n, 0)).toBe("7");
  });

  it("gives back the text that parseAmount read", () => {
    expect(formatAmount(parseAmount("98.76"))).toBe("98.76");
  });

  it("refuses decimals that no token has", () => {
    expect(() => formatAmount(1n, 256)).toThrow(
      expect.objectContaining({ _tag: "InvalidDecimalsError", decimals: 256 }),
    );
  });
});
