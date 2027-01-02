import { Result } from "better-result";
import type { Hex } from "viem";
import { keccak256, stringToHex } from "viem";
import { ChainReadError, ScreeningSendError, UnknownShieldError } from "../src/index.ts";
import type {
  ScreenedShield,
  ScreeningPlan,
  ScreeningPoolReader,
  SendScreeningBatch,
  ShieldState,
} from "../src/index.ts";

export const TOKEN = "0x0dC64E812D9Dd4Dd83fB00Fc874d2EA973130848";
export const CLEAN = "0xC8973D0c369B35CD95bee364715dD123D454296E";
export const LISTED = "0x00000000000000000000000000000000000000aA";

export type SentBatch = ScreeningPlan & { readonly signature: Hex };

export type FakeScreeningPool = ScreeningPoolReader & {
  readonly add: (depositor: string, token?: string, appId?: bigint) => bigint;
  readonly setState: (id: bigint, state: ShieldState) => void;
  readonly send: SendScreeningBatch;
  readonly sent: () => ReadonlyArray<SentBatch>;
  readonly failReads: (fail: boolean) => void;
  readonly failSends: (fail: boolean) => void;
};

const stateAfter = (plan: ScreeningPlan): ShieldState =>
  plan.decision === "approve" ? "approved" : "rejected";

const readError = (): ChainReadError =>
  new ChainReadError({ message: "The fake chain is down.", cause: undefined });

export const fakeScreeningPool = (): FakeScreeningPool => {
  let shields: ReadonlyArray<ScreenedShield> = [];
  let sent: ReadonlyArray<SentBatch> = [];
  let readsFail = false;
  let sendsFail = false;
  return {
    add: (depositor, token = TOKEN, appId = 1n) => {
      const id = BigInt(shields.length + 1);
      shields = [...shields, { id, depositor, token, appId, state: "waiting" }];
      return id;
    },
    setState: (id, state) => {
      shields = shields.map((item) => (item.id === id ? { ...item, state } : item));
    },
    shieldCount: () =>
      Promise.resolve(readsFail ? Result.err(readError()) : Result.ok(BigInt(shields.length))),
    shield: (id) => {
      const found = shields.find((item) => item.id === id);
      if (readsFail) {
        return Promise.resolve(Result.err(readError()));
      }
      return Promise.resolve(
        found === undefined
          ? Result.err(
              new UnknownShieldError({ shieldId: id, message: `Shield ${id} does not exist.` }),
            )
          : Result.ok(found),
      );
    },
    send: (plan, signature) => {
      if (sendsFail) {
        return Promise.resolve(
          Result.err(
            new ScreeningSendError({
              decision: plan.decision,
              shieldIds: plan.shieldIds,
              message: "The fake chain refused the batch.",
              cause: undefined,
            }),
          ),
        );
      }
      sent = [...sent, { ...plan, signature }];
      shields = shields.map((item) =>
        plan.shieldIds.includes(item.id) ? { ...item, state: stateAfter(plan) } : item,
      );
      return Promise.resolve(Result.ok({ txHash: keccak256(stringToHex(`tx-${sent.length}`)) }));
    },
    sent: () => sent,
    failReads: (fail) => {
      readsFail = fail;
    },
    failSends: (fail) => {
      sendsFail = fail;
    },
  };
};
