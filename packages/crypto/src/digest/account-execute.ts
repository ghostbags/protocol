import { Result } from "better-result";
import { bytesToHex, encodeAbiParameters, keccak256, stringToHex } from "viem";
import type { Hex } from "../vectors/file.ts";
import type { DigestFieldError } from "./result-digest.ts";
import {
  fieldError,
  hexBody,
  packAddress,
  packBytes,
  packUint256,
  PROOF_CHAIN_TAG,
} from "./result-digest.ts";

export const ACCOUNT_EXECUTE_TAG = "GhostBags.v1.execute";

export type AccountCall = {
  readonly to: Hex;
  readonly value: bigint;
  readonly data: Hex;
};

export type AccountExecuteFields = {
  readonly chainId: bigint;
  readonly account: Hex;
  readonly call: AccountCall;
  readonly nonce: bigint;
};

const accountDomain = (chainId: bigint, account: Hex): Result<string, DigestFieldError> =>
  packUint256("chainId", chainId).andThen((chain) =>
    packAddress("account", account).map((address) =>
      hexBody(keccak256(`${stringToHex(PROOF_CHAIN_TAG)}${chain}${address}`)),
    ),
  );

const packValue = (value: bigint): Result<string, DigestFieldError> =>
  packUint256("value", value).mapError(() =>
    fieldError("value", "an amount of wei from 0 to 2^256 - 1"),
  );

export const encodeAccountExecute = (fields: AccountExecuteFields): Result<Hex, DigestFieldError> =>
  Result.gen(function* () {
    const domain = yield* accountDomain(fields.chainId, fields.account);
    const to = yield* packAddress("to", fields.call.to);
    const value = yield* packValue(fields.call.value);
    const data = yield* packBytes("data", fields.call.data);
    const nonce = yield* packUint256("nonce", fields.nonce);
    const tag = hexBody(stringToHex(ACCOUNT_EXECUTE_TAG));
    const encoded: Hex = `0x${tag}${domain}${to}${value}${hexBody(keccak256(data))}${nonce}`;
    return Result.ok(encoded);
  });

export const accountExecuteDigest = (fields: AccountExecuteFields): Result<Hex, DigestFieldError> =>
  encodeAccountExecute(fields).map((encoded) => keccak256(encoded));

export const accountExecuteSignature = (publicKey: Uint8Array, signature: Uint8Array): Hex =>
  encodeAbiParameters(
    [{ type: "bytes" }, { type: "bytes" }],
    [bytesToHex(publicKey), bytesToHex(signature)],
  );
