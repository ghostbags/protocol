import { TaggedError } from "better-result";

export class ShieldNotFoundError extends TaggedError("ShieldNotFoundError")<{
  shieldId: bigint;
  message: string;
}> {}
