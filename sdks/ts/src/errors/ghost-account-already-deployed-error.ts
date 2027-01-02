import { TaggedError } from "better-result";

export class GhostAccountAlreadyDeployedError extends TaggedError(
  "GhostAccountAlreadyDeployedError",
)<{
  ghostAccount: `0x${string}`;
  message: string;
}> {}
