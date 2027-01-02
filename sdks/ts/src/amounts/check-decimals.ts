import { Result } from "better-result";
import { InvalidDecimalsError, MAX_DECIMALS } from "../errors/invalid-decimals-error.ts";

export const DEFAULT_DECIMALS = 6;

export const checkDecimals = (decimals: number): Result<number, InvalidDecimalsError> =>
  Number.isInteger(decimals) && decimals >= 0 && decimals <= MAX_DECIMALS
    ? Result.ok(decimals)
    : Result.err(new InvalidDecimalsError({ decimals }));
