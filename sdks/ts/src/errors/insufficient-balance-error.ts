import { TaggedError } from "better-result";
import type { Address } from "../chains/types.ts";

export class InsufficientBalanceError extends TaggedError("InsufficientBalanceError")<{
  token: Address;
  required: bigint;
  available: bigint;
  message: string;
}> {}
