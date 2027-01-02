import { Result } from "better-result";
import { keccak256, stringToHex } from "viem";
import type { Hex } from "../vectors/file.ts";
import { packUint16 } from "./app-registration.ts";
import type { DigestFieldError } from "./result-digest.ts";
import { contractDomain, hexBody, packAddress, packUint256 } from "./result-digest.ts";

export const APP_CHANGE_TAG = "GhostBags.v1.changeApp";

export type AppChangeFields = {
  readonly chainId: bigint;
  readonly ghostPass: Hex;
  readonly appId: bigint;
  readonly feeRecipient: Hex;
  readonly feeBps: number;
  readonly nonce: bigint;
};

export const encodeAppChange = (fields: AppChangeFields): Result<Hex, DigestFieldError> =>
  Result.gen(function* () {
    const domain = yield* contractDomain("ghostPass", fields.chainId, fields.ghostPass);
    const appId = yield* packUint256("appId", fields.appId);
    const feeRecipient = yield* packAddress("feeRecipient", fields.feeRecipient);
    const feeBps = yield* packUint16("feeBps", fields.feeBps);
    const nonce = yield* packUint256("nonce", fields.nonce);
    const tag = hexBody(stringToHex(APP_CHANGE_TAG));
    const encoded: Hex = `0x${tag}${domain}${appId}${feeRecipient}${feeBps}${nonce}`;
    return Result.ok(encoded);
  });

export const appChangeDigest = (fields: AppChangeFields): Result<Hex, DigestFieldError> =>
  encodeAppChange(fields).map((encoded) => keccak256(encoded));
