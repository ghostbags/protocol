import { TaggedError } from "better-result";

export class RpcRequestError extends TaggedError("RpcRequestError")<{
  message: string;
  cause: unknown;
}> {}
