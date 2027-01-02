import { TaggedError } from "better-result";

export class UnknownAssetError extends TaggedError("UnknownAssetError")<{
  asset: number;
  message: string;
}> {}
