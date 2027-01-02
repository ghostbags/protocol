import { Result } from "better-result";
import { encodeAbiParameters, keccak256, stringToHex } from "viem";
import type { DigestFieldError } from "../digest/result-digest.ts";
import {
  fieldError,
  hexBody,
  packAddress,
  packUint256,
  PROOF_CHAIN_TAG,
} from "../digest/result-digest.ts";
import type { Hex } from "../vectors/file.ts";

export const ADMIN_ACTION_TAG = "GhostBags.v1.admin";

export const ADMIN_ACTIONS = [
  "pause",
  "unpause",
  "cancel",
  "setLimits",
  "setProtocolFee",
  "setToken",
  "setCommitteeKeys",
  "setScreenerKey",
] as const;

export type AdminActionKind = (typeof ADMIN_ACTIONS)[number];

export type AdminAction =
  | { readonly kind: "pause" }
  | { readonly kind: "unpause" }
  | { readonly kind: "cancel"; readonly actionId: Hex }
  | {
      readonly kind: "setLimits";
      readonly minShield: bigint;
      readonly maxShield: bigint;
      readonly poolCap: bigint;
    }
  | { readonly kind: "setProtocolFee"; readonly protocolFeeBps: number }
  | { readonly kind: "setToken"; readonly token: Hex; readonly approved: boolean }
  | { readonly kind: "setCommitteeKeys"; readonly keyHashes: readonly [Hex, Hex, Hex] }
  | { readonly kind: "setScreenerKey"; readonly keyHash: Hex };

export type AdminActionFields = {
  readonly chainId: bigint;
  readonly admin: Hex;
  readonly nonce: bigint;
  readonly action: AdminAction;
};

export const adminActionCode = (action: AdminAction): number => ADMIN_ACTIONS.indexOf(action.kind);

const encodeParameters = (action: AdminAction): Hex => {
  switch (action.kind) {
    case "pause":
    case "unpause":
      return "0x";
    case "cancel":
      return encodeAbiParameters([{ type: "bytes32" }], [action.actionId]);
    case "setLimits":
      return encodeAbiParameters(
        [{ type: "uint64" }, { type: "uint64" }, { type: "uint64" }],
        [action.minShield, action.maxShield, action.poolCap],
      );
    case "setProtocolFee":
      return encodeAbiParameters([{ type: "uint16" }], [action.protocolFeeBps]);
    case "setToken":
      return encodeAbiParameters(
        [{ type: "address" }, { type: "bool" }],
        [action.token, action.approved],
      );
    case "setCommitteeKeys":
      return encodeAbiParameters([{ type: "bytes32[3]" }], [action.keyHashes]);
    case "setScreenerKey":
      return encodeAbiParameters([{ type: "bytes32" }], [action.keyHash]);
    default: {
      const unknown: never = action;
      return unknown;
    }
  }
};

export const adminActionData = (action: AdminAction): Result<Hex, DigestFieldError> =>
  Result.try(() => encodeParameters(action)).mapError(() =>
    fieldError("action", `a "${action.kind}" action with parameters in the range of their types`),
  );

const adminDomain = (chainId: bigint, admin: Hex): Result<string, DigestFieldError> =>
  packUint256("chainId", chainId).andThen((chain) =>
    packAddress("admin", admin).map((address) =>
      hexBody(keccak256(`${stringToHex(PROOF_CHAIN_TAG)}${chain}${address}`)),
    ),
  );

export const encodeAdminAction = (fields: AdminActionFields): Result<Hex, DigestFieldError> =>
  Result.gen(function* () {
    const domain = yield* adminDomain(fields.chainId, fields.admin);
    const data = yield* adminActionData(fields.action);
    const nonce = yield* packUint256("nonce", fields.nonce);
    const tag = hexBody(stringToHex(ADMIN_ACTION_TAG));
    const code = adminActionCode(fields.action).toString(16).padStart(2, "0");
    const encoded: Hex = `0x${tag}${domain}${code}${hexBody(keccak256(data))}${nonce}`;
    return Result.ok(encoded);
  });

export const adminActionDigest = (fields: AdminActionFields): Result<Hex, DigestFieldError> =>
  encodeAdminAction(fields).map((encoded) => keccak256(encoded));
