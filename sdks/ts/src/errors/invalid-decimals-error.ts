import { TaggedError } from "better-result";

export const MAX_DECIMALS = 255;

export class InvalidDecimalsError extends TaggedError("InvalidDecimalsError")<{
  decimals: number;
  message: string;
}> {
  constructor(args: { readonly decimals: number }) {
    super({
      ...args,
      message: `A token has a whole number of decimals from 0 to ${MAX_DECIMALS}, but it is ${args.decimals}.`,
    });
  }
}
