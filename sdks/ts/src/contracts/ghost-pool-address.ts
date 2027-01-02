import { Result } from "better-result";
import type { Address, ChainContract } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";

export const ghostPoolContract = (
  client: GhostClientData,
): Result<ChainContract, ContractNotDeployedError> => {
  const contract = client.chain.contracts["ghostPool"];
  return contract === undefined
    ? Result.err(
        new ContractNotDeployedError({
          contract: "ghostPool",
          chainId: client.chain.id,
          message: `GhostPool is not deployed on chain ${client.chain.id}. Use a chain from @ghostbags/sdk/chains that lists it.`,
        }),
      )
    : Result.ok(contract);
};

export const ghostPoolAddress = (
  client: GhostClientData,
): Result<Address, ContractNotDeployedError> =>
  ghostPoolContract(client).map((contract) => contract.address);
