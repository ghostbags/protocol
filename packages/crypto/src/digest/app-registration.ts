import { Result } from "better-result";
import { keccak256, stringToHex } from "viem";
import type { Hex } from "../vectors/file.ts";
import type { DigestFieldError } from "./result-digest.ts";
import { contractDomain, fieldError, hexBody, packAddress, packUint256 } from "./result-digest.ts";

export const APP_REGISTRATION_TAG = "GhostBags.v1.registerApp";

const UINT16_MAX = 65_535;

export type AppRegistrationFields = {
  readonly chainId: bigint;
  readonly ghostPass: Hex;
  readonly holder: Hex;
  readonly name: string;
  readonly feeRecipient: Hex;
  readonly feeBps: number;
  readonly nonce: bigint;
};

export const packUint16 = (field: string, value: number): Result<string, DigestFieldError> =>
  Number.isInteger(value) && value >= 0 && value <= UINT16_MAX
    ? Result.ok(value.toString(16).padStart(4, "0"))
    : Result.err(fieldError(field, `an integer from 0 to ${UINT16_MAX}`));

const nameHash = (name: string): string => hexBody(keccak256(stringToHex(name)));

export const encodeAppRegistration = (
  fields: AppRegistrationFields,
): Result<Hex, DigestFieldError> =>
  Result.gen(function* () {
    const domain = yield* contractDomain("ghostPass", fields.chainId, fields.ghostPass);
    const holder = yield* packAddress("holder", fields.holder);
    const feeRecipient = yield* packAddress("feeRecipient", fields.feeRecipient);
    const feeBps = yield* packUint16("feeBps", fields.feeBps);
    const nonce = yield* packUint256("nonce", fields.nonce);
    const tag = hexBody(stringToHex(APP_REGISTRATION_TAG));
    const encoded: Hex = `0x${tag}${domain}${holder}${nameHash(fields.name)}${feeRecipient}${feeBps}${nonce}`;
    return Result.ok(encoded);
  });

export const appRegistrationDigest = (
  fields: AppRegistrationFields,
): Result<Hex, DigestFieldError> =>
  encodeAppRegistration(fields).map((encoded) => keccak256(encoded));
