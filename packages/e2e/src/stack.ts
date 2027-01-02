import type { Result } from "better-result";
import type { GhostChain } from "@ghostbags/sdk/chains";
import type { Address, Hex } from "viem";
import type { E2eConfig } from "./config.ts";
import type { SignedMessage } from "./services.ts";
import type { E2eStepError } from "./errors.ts";

export type Wallet = {
  readonly address: Address;
  readonly key: Hex;
};

export type NodeControl = {
  readonly stop: (index: 0 | 1 | 2) => Promise<void>;
  readonly start: (index: 0 | 1 | 2) => Promise<Result<void, E2eStepError>>;
};

export type ScreenerControl = {
  readonly stop: () => Promise<void>;
  readonly start: () => Promise<Result<void, E2eStepError>>;
};

export type RecordedTransaction = {
  readonly label: string;
  readonly transactionHash: Hex;
  readonly link: string;
};

export type Stack = {
  readonly network: E2eConfig["network"];
  readonly chain: GhostChain;
  readonly rpcUrl: string;
  readonly token: Address;
  readonly indexerUrl: string;
  readonly verifierUrls: readonly [string, string, string];
  readonly refundDelay: number;
  readonly maxWaitSeconds: number;
  readonly newWallet: (tokens: bigint) => Promise<Result<Wallet, E2eStepError>>;
  readonly listedWallet: Wallet | undefined;
  readonly acceptSignature: (signed: SignedMessage) => Promise<void>;
  readonly waitUntil: (timestamp: bigint) => Promise<Result<void, E2eStepError>>;
  readonly nodes: NodeControl | undefined;
  readonly screener: ScreenerControl | undefined;
  readonly canRegisterApps: boolean;
  readonly record: (label: string, transactionHash: Hex) => void;
  readonly transactions: () => ReadonlyArray<RecordedTransaction>;
  readonly close: () => Promise<void>;
};

export const transactionRecorder = (chain: GhostChain) => {
  const recorded: Array<RecordedTransaction> = [];
  return {
    record: (label: string, transactionHash: Hex): void => {
      recorded.push({
        label,
        transactionHash,
        link: `${chain.blockExplorers.default.url}/tx/${transactionHash}`,
      });
    },
    transactions: (): ReadonlyArray<RecordedTransaction> => [...recorded],
  };
};
