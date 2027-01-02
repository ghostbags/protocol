import type { Result } from "better-result";
import { TaggedError } from "better-result";
import type { Hex } from "viem";
import type { ChainReadError } from "../indexer/log-follower.ts";
import type { QueuedShield, ScreeningPlan } from "./batches.ts";

export const SHIELD_STATES = ["waiting", "approved", "rejected", "refunded", "committed"] as const;

export type ShieldState = (typeof SHIELD_STATES)[number];

export type ScreenedShield = QueuedShield & {
  readonly state: ShieldState;
};

export class UnknownShieldError extends TaggedError("UnknownShieldError")<{
  shieldId: bigint;
  message: string;
}> {}

export type ReadShieldError = ChainReadError | UnknownShieldError;

export type ScreeningPoolReader = {
  readonly shieldCount: () => Promise<Result<bigint, ChainReadError>>;
  readonly shield: (id: bigint) => Promise<Result<ScreenedShield, ReadShieldError>>;
};

export class ScreeningSendError extends TaggedError("ScreeningSendError")<{
  decision: ScreeningPlan["decision"];
  shieldIds: ReadonlyArray<bigint>;
  message: string;
  cause: unknown;
}> {}

export class ScreeningRevertedError extends TaggedError("ScreeningRevertedError")<{
  decision: ScreeningPlan["decision"];
  shieldIds: ReadonlyArray<bigint>;
  txHash: Hex;
  message: string;
}> {}

export type ScreeningTxError = ScreeningSendError | ScreeningRevertedError;

export type ScreeningSent = {
  readonly txHash: Hex;
};

export type SendScreeningBatch = (
  plan: ScreeningPlan,
  signature: Hex,
) => Promise<Result<ScreeningSent, ScreeningTxError>>;
