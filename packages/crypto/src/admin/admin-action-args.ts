import { Result, TaggedError } from "better-result";
import { isAddress } from "viem";
import type { Hex } from "../vectors/file.ts";
import type { AdminAction } from "./admin-action.ts";

export class InvalidAdminActionArgsError extends TaggedError("InvalidAdminActionArgsError")<{
  words: ReadonlyArray<string>;
  message: string;
}> {}

const USAGE = [
  "pause",
  "unpause",
  "cancel <actionId>",
  "setLimits <minShield> <maxShield> <poolCap>",
  "setProtocolFee <bps>",
  "setToken <token> <true|false>",
  "setCommitteeKeys <keyHash1> <keyHash2> <keyHash3>",
  "setScreenerKey <keyHash>",
].join(", ");

const isWord32 = (value: string | undefined): value is Hex =>
  value !== undefined && /^0x[0-9a-fA-F]{64}$/.test(value);

const isAddressWord = (value: string | undefined): value is Hex =>
  value !== undefined && isAddress(value, { strict: true });

const isWhole = (value: string | undefined): value is string =>
  value !== undefined && /^(?:0|[1-9][0-9]*)$/.test(value);

const isFlag = (value: string | undefined): value is "true" | "false" =>
  value === "true" || value === "false";

const actionOf = (words: ReadonlyArray<string>): AdminAction | undefined => {
  const [kind, first, second, third, ...rest] = words;
  const count = words.length;
  if (kind === undefined || rest.length > 0) {
    return undefined;
  }
  switch (kind) {
    case "pause":
    case "unpause":
      return count === 1 ? { kind } : undefined;
    case "cancel":
      return count === 2 && isWord32(first) ? { kind, actionId: first } : undefined;
    case "setLimits":
      return isWhole(first) && isWhole(second) && isWhole(third)
        ? { kind, minShield: BigInt(first), maxShield: BigInt(second), poolCap: BigInt(third) }
        : undefined;
    case "setProtocolFee":
      return count === 2 && isWhole(first) ? { kind, protocolFeeBps: Number(first) } : undefined;
    case "setToken":
      return count === 3 && isAddressWord(first) && isFlag(second)
        ? { kind, token: first, approved: second === "true" }
        : undefined;
    case "setCommitteeKeys":
      return isWord32(first) && isWord32(second) && isWord32(third)
        ? { kind, keyHashes: [first, second, third] }
        : undefined;
    case "setScreenerKey":
      return count === 2 && isWord32(first) ? { kind, keyHash: first } : undefined;
    default:
      return undefined;
  }
};

export const parseAdminActionArgs = (
  words: ReadonlyArray<string>,
): Result<AdminAction, InvalidAdminActionArgsError> => {
  const action = actionOf(words);
  return action === undefined
    ? Result.err(
        new InvalidAdminActionArgsError({
          words,
          message: `"${words.join(" ")}" is not an admin action. Use one of: ${USAGE}.`,
        }),
      )
    : Result.ok(action);
};
