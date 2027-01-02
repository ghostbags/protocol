import { isSpendingKeyOf } from "@ghostbags/crypto";
import type { Bag, CryptoNotLoadedError } from "@ghostbags/crypto";
import { Result } from "better-result";
import { NoSpendingKeyError } from "../errors/no-spending-key-error.ts";

export const checkSpendingKey = (
  bag: Bag,
  action: string,
): Result<Bag, CryptoNotLoadedError | NoSpendingKeyError> =>
  isSpendingKeyOf(bag.spendingKey, bag.owner).andThen((owns) =>
    owns
      ? Result.ok(bag)
      : Result.err(
          new NoSpendingKeyError({
            message: `The Bag has no spending key for its owner, so it cannot ${action}. A View key, and any key taken from it, can only read. Open the Bag from its seed with openBag to ${action}.`,
          }),
        ),
  );
