import { TaggedError } from "better-result";

export class InvalidAmountTextError extends TaggedError("InvalidAmountTextError")<{
  text: string;
  decimals: number;
  message: string;
}> {
  constructor(args: { readonly text: string; readonly decimals: number }) {
    super({
      ...args,
      message: `An amount is digits with at most ${args.decimals} digits after one ".", for example "40" or "0.5", but it is ${JSON.stringify(args.text)}.`,
    });
  }
}
