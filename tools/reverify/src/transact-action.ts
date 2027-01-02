import { decodeTransactData, PRIVATE_SEND_ACTION } from "@ghostbags/crypto";
import type { PrivateSendData, TransactDataError } from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import { decodeAbiParameters } from "viem";
import type { Hex } from "viem";

export type TransactAction = {
  readonly action: "privateSend";
  readonly data: PrivateSendData;
};

export class UnknownActionError extends TaggedError("UnknownActionError")<{
  action: number | undefined;
  message: string;
}> {}

const ACTION_WORD = [{ type: "uint8" }] as const;

const unknownAction = (action: number | undefined): UnknownActionError =>
  new UnknownActionError({
    action,
    message:
      action === undefined
        ? "The transact public data does not start with an action word."
        : `The transact public data has action ${action}, and this command knows only action ${PRIVATE_SEND_ACTION} (Private send).`,
  });

const actionWord = (publicData: Hex): Result<number, UnknownActionError> =>
  Result.try({
    try: () => decodeAbiParameters(ACTION_WORD, publicData)[0],
    catch: () => unknownAction(undefined),
  });

export const transactAction = (
  publicData: Hex,
): Result<TransactAction, UnknownActionError | TransactDataError> =>
  actionWord(publicData).andThen((action) => {
    switch (action) {
      case PRIVATE_SEND_ACTION:
        return decodeTransactData(publicData).map((data) => ({
          action: "privateSend" as const,
          data,
        }));
      default:
        return Result.err(unknownAction(action));
    }
  });
