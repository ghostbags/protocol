import { TaggedError } from "better-result";

export class AppChangeFailedError extends TaggedError("AppChangeFailedError")<{
  transactionHash: `0x${string}`;
  message: string;
}> {}
