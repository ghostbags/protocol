import { Result } from "better-result";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";

export const ghostPassAddress = (
  client: GhostClientData,
): Result<Address, ContractNotDeployedError> => {
  const contract = client.chain.contracts["ghostPass"];
  return contract === undefined
    ? Result.err(
        new ContractNotDeployedError({
          contract: "ghostPass",
          chainId: client.chain.id,
          message: `GhostPass is not deployed on chain ${client.chain.id}. Use a chain from @ghostbags/sdk/chains that lists it.`,
        }),
      )
    : Result.ok(contract.address);
};
