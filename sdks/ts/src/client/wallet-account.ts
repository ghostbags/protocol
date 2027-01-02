import { Result } from "better-result";
import { createWalletClient } from "viem";
import type { Address } from "../chains/types.ts";
import { NoWalletAccountError } from "../errors/no-wallet-account-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { toViemTransport } from "../transports/to-viem-transport.ts";
import type { GhostClientData } from "./create-ghost-client.ts";

const firstAccount = (addresses: ReadonlyArray<Address>): Result<Address, NoWalletAccountError> => {
  const [first] = addresses;
  return first === undefined
    ? Result.err(
        new NoWalletAccountError({
          message: "The wallet has no account. Connect an account, then submit again.",
        }),
      )
    : Result.ok(first);
};

export const walletAccount = async (
  client: GhostClientData,
  account: Address | undefined,
): Promise<Result<Address, NoWalletAccountError | ChainError>> =>
  account === undefined
    ? (
        await Result.tryPromise({
          try: () =>
            createWalletClient({
              chain: client.chain,
              transport: toViemTransport(client.transport),
            }).getAddresses(),
          catch: toChainError,
        })
      ).andThen(firstAccount)
    : Result.ok(account);
