import { Result } from "better-result";
import { InvalidAmountTextError } from "../errors/invalid-amount-text-error.ts";
import type { InvalidDecimalsError } from "../errors/invalid-decimals-error.ts";
import { throwOnErrorSync } from "../shell/throw-on-error.ts";
import { checkDecimals, DEFAULT_DECIMALS } from "./check-decimals.ts";

export type ParseAmountErrorType = InvalidAmountTextError | InvalidDecimalsError;

const AMOUNT_PATTERN = /^(?<whole>[0-9]+)(?:\.(?<fraction>[0-9]+))?$/;

const toBaseUnits = (text: string, decimals: number): Result<bigint, InvalidAmountTextError> => {
  const parts = AMOUNT_PATTERN.exec(text)?.groups;
  const whole = parts?.["whole"];
  const fraction = parts?.["fraction"] ?? "";
  if (whole === undefined || fraction.length > decimals) {
    return Result.err(new InvalidAmountTextError({ text, decimals }));
  }
  return Result.ok(BigInt(`${whole}${fraction.padEnd(decimals, "0")}`));
};

const parseAmountResult = (
  text: string,
  decimals: number = DEFAULT_DECIMALS,
): Result<bigint, ParseAmountErrorType> =>
  checkDecimals(decimals).andThen((checked) => toBaseUnits(text, checked));

export const parseAmount: (text: string, decimals?: number) => bigint =
  throwOnErrorSync(parseAmountResult);
