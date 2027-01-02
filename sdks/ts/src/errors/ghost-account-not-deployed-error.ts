import { TaggedError } from "better-result";

export class GhostAccountNotDeployedError extends TaggedError("GhostAccountNotDeployedError")<{
  ghostAccount: `0x${string}`;
  message: string;
}> {}
