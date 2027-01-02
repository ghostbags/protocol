import { TaggedError } from "better-result";
import type { Address } from "../chains/types.ts";

export class MergeNeededError extends TaggedError("MergeNeededError")<{
  token: Address;
  required: bigint;
  available: bigint;
  largestSend: bigint;
  message: string;
}> {}
