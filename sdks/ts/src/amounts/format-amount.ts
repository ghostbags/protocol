import type { Result } from "better-result";
import type { InvalidDecimalsError } from "../errors/invalid-decimals-error.ts";
import { throwOnErrorSync } from "../shell/throw-on-error.ts";
import { checkDecimals, DEFAULT_DECIMALS } from "./check-decimals.ts";

export type FormatAmountErrorType = InvalidDecimalsError;

const toText = (value: bigint, decimals: number): string => {
  const sign = value < 0n ? "-" : "";
  const digits = (value < 0n ? -value : value).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return fraction === "" ? `${sign}${whole}` : `${sign}${whole}.${fraction}`;
};

const formatAmountResult = (
  value: bigint,
  decimals: number = DEFAULT_DECIMALS,
): Result<string, FormatAmountErrorType> =>
  checkDecimals(decimals).map((checked) => toText(value, checked));

export const formatAmount: (value: bigint, decimals?: number) => string =
  throwOnErrorSync(formatAmountResult);
