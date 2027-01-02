import { TaggedError } from "better-result";

export class ContractNotDeployedError extends TaggedError("ContractNotDeployedError")<{
  contract: string;
  chainId: number;
  message: string;
}> {}
