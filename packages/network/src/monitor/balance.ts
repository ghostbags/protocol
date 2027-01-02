import { Result, TaggedError } from "better-result";
import type { Address } from "viem";
import { createPublicClient, http } from "viem";

export class BalanceReadError extends TaggedError("BalanceReadError")<{
  address: Address;
  message: string;
}> {}

export type ReadBalance = (address: Address) => Promise<Result<bigint, BalanceReadError>>;

export const chainBalanceReader = (rpcUrl: string, timeoutMs: number): ReadBalance => {
  const client = createPublicClient({
    transport: http(rpcUrl, { timeout: timeoutMs, retryCount: 0 }),
  });
  return (address) =>
    Result.tryPromise({
      try: () => client.getBalance({ address }),
      catch: () =>
        new BalanceReadError({ address, message: `The chain gives no balance for ${address}.` }),
    });
};
