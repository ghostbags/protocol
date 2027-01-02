import { describe, expect, it } from "vite-plus/test";
import { createBagSeed } from "../src/index.ts";

describe("createBagSeed", () => {
  it("takes 32 bytes from the random source", () => {
    const requests: Array<number> = [];
    const seed = createBagSeed((length) => {
      requests.push(length);
      return new Uint8Array(length).fill(9);
    });

    expect(requests).toEqual([32]);
    expect(seed).toEqual(new Uint8Array(32).fill(9));
  });

  it("gives a new seed for each new random value", () => {
    const counter = { next: 0 };
    const source = (length: number): Uint8Array => {
      counter.next += 1;
      return new Uint8Array(length).fill(counter.next);
    };

    expect(createBagSeed(source)).not.toEqual(createBagSeed(source));
  });

  it("stops with a panic when the random source gives the wrong length", () => {
    expect(() => createBagSeed(() => new Uint8Array(31))).toThrow(/32 bytes/);
  });
});
