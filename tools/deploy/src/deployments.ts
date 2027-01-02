import { Result, TaggedError } from "better-result";
import { getAddress, hexToNumber } from "viem";
import type { Address, Hash } from "viem";
import { parseBroadcast } from "./broadcast.ts";
import type {
  Broadcast,
  BroadcastError,
  BroadcastReceipt,
  BroadcastTransaction,
} from "./broadcast.ts";

export type Deployment = {
  readonly contract: string;
  readonly chainId: number;
  readonly address: Address;
  readonly transactionHash: Hash;
  readonly blockNumber: number;
  readonly deployer: Address;
};

export type DeploymentFile = {
  readonly deployment: Deployment;
  readonly path: string;
  readonly content: string;
};

export class MissingReceiptError extends TaggedError("MissingReceiptError")<{
  contract: string;
  transactionHash: Hash;
  message: string;
}> {}

export class RevertedDeploymentError extends TaggedError("RevertedDeploymentError")<{
  contract: string;
  transactionHash: Hash;
  message: string;
}> {}

export class DuplicateContractError extends TaggedError("DuplicateContractError")<{
  contract: string;
  message: string;
}> {}

export type DeploymentError =
  | BroadcastError
  | MissingReceiptError
  | RevertedDeploymentError
  | DuplicateContractError;

type ContractCreation = BroadcastTransaction & {
  readonly contractName: string;
  readonly contractAddress: Address;
};

const CREATION_TYPES: ReadonlySet<string> = new Set(["CREATE", "CREATE2"]);

const isContractCreation = (transaction: BroadcastTransaction): transaction is ContractCreation =>
  CREATION_TYPES.has(transaction.transactionType) &&
  transaction.contractName !== null &&
  transaction.contractAddress !== null;

const SUCCESS = 1;

const toDeployment =
  (broadcast: Broadcast) =>
  (
    creation: ContractCreation,
  ): Result<Deployment, MissingReceiptError | RevertedDeploymentError> => {
    const receipt: BroadcastReceipt | undefined = broadcast.receipts.find(
      (candidate) => candidate.transactionHash.toLowerCase() === creation.hash.toLowerCase(),
    );
    if (receipt === undefined) {
      return Result.err(
        new MissingReceiptError({
          contract: creation.contractName,
          transactionHash: creation.hash,
          message: `The deployment of ${creation.contractName} in ${creation.hash} has no receipt. Wait until the transaction is in a block, then run forge script with --resume.`,
        }),
      );
    }
    if (hexToNumber(receipt.status) !== SUCCESS) {
      return Result.err(
        new RevertedDeploymentError({
          contract: creation.contractName,
          transactionHash: creation.hash,
          message: `The deployment of ${creation.contractName} in ${creation.hash} reverted.`,
        }),
      );
    }
    return Result.ok({
      contract: creation.contractName,
      chainId: broadcast.chainId,
      address: getAddress(creation.contractAddress),
      transactionHash: receipt.transactionHash,
      blockNumber: hexToNumber(receipt.blockNumber),
      deployer: getAddress(receipt.from),
    });
  };

const checkUniqueContracts = (
  deployments: ReadonlyArray<Deployment>,
): Result<ReadonlyArray<Deployment>, DuplicateContractError> => {
  const duplicate = deployments.find((deployment, index) =>
    deployments.slice(0, index).some((earlier) => earlier.contract === deployment.contract),
  );
  return duplicate === undefined
    ? Result.ok(deployments)
    : Result.err(
        new DuplicateContractError({
          contract: duplicate.contract,
          message: `The broadcast deploys ${duplicate.contract} more than once, so one deployments file cannot hold it. Deploy it from a separate script.`,
        }),
      );
};

export const deploymentsFromBroadcast = (
  broadcast: Broadcast,
): Result<
  ReadonlyArray<Deployment>,
  MissingReceiptError | RevertedDeploymentError | DuplicateContractError
> =>
  Result.all(
    broadcast.transactions.filter(isContractCreation).map(toDeployment(broadcast)),
  ).andThen(checkUniqueContracts);

export const deploymentPath = (deployment: Deployment): string =>
  `${deployment.chainId}/${deployment.contract}.json`;

export const formatDeployment = (deployment: Deployment): string =>
  `${JSON.stringify(
    {
      contract: deployment.contract,
      chainId: deployment.chainId,
      address: deployment.address,
      transactionHash: deployment.transactionHash,
      blockNumber: deployment.blockNumber,
      deployer: deployment.deployer,
    },
    null,
    2,
  )}\n`;

export const deploymentFiles = (
  broadcastJson: string,
): Result<ReadonlyArray<DeploymentFile>, DeploymentError> =>
  parseBroadcast(broadcastJson)
    .andThen(deploymentsFromBroadcast)
    .map((deployments) =>
      deployments.map((deployment) => ({
        deployment,
        path: deploymentPath(deployment),
        content: formatDeployment(deployment),
      })),
    );
