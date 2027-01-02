import { Result } from "better-result";
import { InvalidAppFeeError } from "../errors/invalid-app-fee-error.ts";

export const MAX_APP_FEE_BPS = 30;

export const checkAppFee = (feeBps: number): Result<number, InvalidAppFeeError> =>
  Number.isInteger(feeBps) && feeBps >= 0 && feeBps <= MAX_APP_FEE_BPS
    ? Result.ok(feeBps)
    : Result.err(
        new InvalidAppFeeError({
          feeBps,
          maxFeeBps: MAX_APP_FEE_BPS,
          message: `An App fee is a whole number of basis points from 0 to ${MAX_APP_FEE_BPS}, but it is ${feeBps}.`,
        }),
      );
