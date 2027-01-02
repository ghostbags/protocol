import { describe, expect, it } from "vite-plus/test";
import { decodePoolCall } from "../src/index.ts";
import { PRIVATE_SEND_POOL, SHIELD_POOL, transaction } from "./fixtures.ts";

describe("decodePoolCall", () => {
  it("reads the signed result and the signatures of a transact call", () => {
    const call = decodePoolCall(transaction(PRIVATE_SEND_POOL, "0x23ef").input);

    expect(call.isOk()).toBe(true);
    if (call.isErr()) {
      return;
    }
    expect(call.value.kind).toBe("transact");
    expect(call.value.result).toMatchObject({
      proofHash: "0xf00561802c8e874bd1333db85338ae9a0d6d941f8aafff35973797de8590b494",
      oldRoot:
        "0xe49cdb0fb9c152481d0c696322fa9167e2b9c102e3744a6404f98a127ae3fd690faeaf785c0be778787db91e072ccb27",
      newRoot:
        "0xb6cbc055c4f9d327643b1406fb8a4a019176e268aa1a147406731717c343e86f13114511db47811871b06a05d9f9225b",
      nonce: 2n,
    });
    expect(call.value.signatures.map((signature) => signature.node)).toEqual([1, 2, 3]);
  });

  it("reads a commitShields call with 2 signatures", () => {
    const call = decodePoolCall(transaction(SHIELD_POOL, "0x764b").input);

    expect(call.isOk()).toBe(true);
    if (call.isErr()) {
      return;
    }
    expect(call.value.kind).toBe("commitShields");
    expect(call.value.result.nonce).toBe(2n);
    expect(call.value.signatures).toHaveLength(2);
  });

  it("refuses input that is not a transact or commitShields call", () => {
    const call = decodePoolCall("0xa9059cbb");

    expect(call.isErr()).toBe(true);
    expect(call.isErr() && call.error._tag).toBe("NotAPoolResultCallError");
  });
});
